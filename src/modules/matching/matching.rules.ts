import { cosine } from "@/modules/ai";
import { distanceM, fromGeoJson } from "@/modules/config";
import type { ListingDocument } from "@/modules/listings";
import { DAY_MS } from "@/shared/dates";
import type { FieldIssue } from "@/shared/errors";
import {
  clamp01,
  mean,
  overlap,
  round3,
  sameFolded,
  wordsOf,
} from "./matching.utils";
import type { MatchReason, SideStatus } from "./models";

// The pure rules of matching (spec §6): which pairs are candidates and what a
// pair scores. No port, no clock, no database. An ID document is never compared
// on its text: its keyed number hash, and the masked fields a visitor reads
// (the number's first characters, the holder's first name and initial), alone.

// The statuses the other side of a match is shown in.
export const PUBLIC = ["OPEN", "CLAIMED"] as const;

export interface MatchWeights {
  text: number;
  distance: number;
  date: number;
  attributes: number;
}

export interface MatchTuning {
  threshold: number;
  weights: MatchWeights;
}

// The threshold and weights until the platform admin tunes them (spec §6).
export const DEFAULT_TUNING: MatchTuning = {
  threshold: 0.6,
  weights: { text: 0.4, distance: 0.25, date: 0.15, attributes: 0.2 },
};

// A found item may lie this far outside the loss area, and be found this many
// days before the loss was declared (clocks and memories differ).
export const PLACE_MARGIN_M = 2_000;
export const DATE_SLACK_DAYS = 2;
// A found item this many days after the loss scores nothing for its date.
export const DATE_HORIZON_DAYS = 30;

// The part of a listing the rules read. The sealed fields are not in it.
export type Matchable = Pick<
  ListingDocument,
  | "categoryKey"
  | "documentType"
  | "countryCode"
  | "date"
  | "title"
  | "description"
  | "attributes"
  | "place"
  | "idNumberHash"
  | "public"
  | "embedding"
>;

export interface Scored {
  score: number;
  reasons: MatchReason[];
}

const daysBetween = (lost: Matchable, found: Matchable) =>
  (found.date.getTime() - lost.date.getTime()) / DAY_MS;

const metresBetween = (lost: Matchable, found: Matchable) =>
  distanceM(fromGeoJson(lost.place.point), fromGeoJson(found.place.point));

const reach = (lost: Matchable) => (lost.place.radiusM ?? 0) + PLACE_MARGIN_M;

// Whether two listings of opposite kinds may be the same item: the same
// country, category and document type, the found point within the loss area
// plus 2 km, and found on or after the loss minus 2 days.
export function isCandidate(lost: Matchable, found: Matchable): boolean {
  return (
    lost.countryCode === found.countryCode &&
    lost.categoryKey === found.categoryKey &&
    lost.documentType === found.documentType &&
    daysBetween(lost, found) >= -DATE_SLACK_DAYS &&
    metresBetween(lost, found) <= reach(lost)
  );
}

// An ID document pair with one keyed number hash is the same document.
export const sameDocument = (lost: Matchable, found: Matchable) =>
  lost.documentType !== null &&
  lost.documentType === found.documentType &&
  lost.countryCode === found.countryCode &&
  lost.idNumberHash !== null &&
  lost.idNumberHash === found.idNumberHash;

// How alike two objects read: the cosine of their vectors when both came from
// one model, else the overlap of their words. An ID document: the holder's
// first name and initial, as visitors read them, when both have one.
function textPart(lost: Matchable, found: Matchable): number | null {
  if (lost.documentType !== null) {
    const [a, b] = [lost.public.holderHint, found.public.holderHint];
    return a === null || b === null ? null : Number(sameFolded(a, b));
  }
  const [a, b] = [lost.embedding, found.embedding];
  if (a && b && a.model === b.model) {
    return clamp01(cosine(a.vector, b.vector));
  }
  return overlap(
    wordsOf(`${lost.title} ${lost.description}`),
    wordsOf(`${found.title} ${found.description}`),
  );
}

// Colours, brand and marks, each compared when both sides give one, then
// averaged. An ID document: the number's masked form, equal or not.
function attributesPart(lost: Matchable, found: Matchable): number | null {
  if (lost.documentType !== null) {
    const [a, b] = [lost.public.maskedNumber, found.public.maskedNumber];
    return a === null || b === null ? null : Number(a === b);
  }
  const [x, y] = [lost.attributes, found.attributes];
  const brand =
    x.brand === null || y.brand === null
      ? null
      : Number(sameFolded(x.brand, y.brand));
  return mean([
    overlap(wordsOf(x.colours.join(" ")), wordsOf(y.colours.join(" "))),
    brand,
    overlap(wordsOf(x.marks ?? ""), wordsOf(y.marks ?? "")),
  ]);
}

// The score of a pair (spec §6): 1 for one document, else null when the pair
// is no candidate, else the weighted sum of its parts. A part nobody could
// compare (no text on a side, no attribute given) leaves the sum: the others'
// weights are scaled up to fill it, so a bare listing is not punished.
export function scoreOf(
  lost: Matchable,
  found: Matchable,
  weights: MatchWeights,
): Scored | null {
  if (sameDocument(lost, found)) {
    return { score: 1, reasons: ["ID_NUMBER", "CATEGORY"] };
  }
  if (!isCandidate(lost, found)) return null;
  const parts = {
    text: textPart(lost, found),
    distance: clamp01(1 - metresBetween(lost, found) / reach(lost)),
    date: clamp01(
      1 - Math.max(0, daysBetween(lost, found)) / DATE_HORIZON_DAYS,
    ),
    attributes: attributesPart(lost, found),
  };
  let [sum, total] = [0, 0];
  for (const key of ["text", "distance", "date", "attributes"] as const) {
    const part = parts[key];
    if (part === null) continue;
    sum += part * weights[key];
    total += weights[key];
  }
  const reasons: MatchReason[] = ["CATEGORY"];
  const named = [
    ["TEXT", parts.text],
    ["PLACE", parts.distance],
    ["DATE", parts.date],
    ["ATTRIBUTES", parts.attributes],
  ] as const;
  for (const [reason, part] of named) {
    if (part !== null && part >= 0.5) reasons.push(reason);
  }
  return { score: total === 0 ? 0 : round3(sum / total), reasons };
}

// The issues of a tuning the admin sent: a threshold in (0, 1], every weight
// in [0, 1], the four weights adding up to 1.
export function tuningIssues(input: MatchTuning): FieldIssue[] {
  const issues: FieldIssue[] = [];
  if (!(input.threshold > 0 && input.threshold <= 1)) {
    issues.push({
      path: "input.threshold",
      code: "validation.errors.out-of-range",
    });
  }
  const values = Object.values(input.weights);
  const sum = values.reduce((a, b) => a + b, 0);
  if (values.some((w) => !(w >= 0 && w <= 1)) || Math.abs(sum - 1) > 0.001) {
    issues.push({ path: "input.weights", code: "validation.errors.invalid" });
  }
  return issues;
}

// What a side reads of a match: claimed once an owner's claim was accepted,
// else the side's own state.
export const statusOf = (
  match: { claimedAt: Date | null },
  side: SideStatus,
): SideStatus | "CLAIMED" => (match.claimedAt === null ? side : "CLAIMED");
