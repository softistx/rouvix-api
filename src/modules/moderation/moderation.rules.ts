import type { FieldIssue } from "@/shared/errors";

// The longest reason a reporter or a moderator gives, and the longest note.
export const REASON_MAX = 500;
export const NOTE_MAX = 1000;

// The reasons of the rules' own reports (no reporter).
export const AUTO_REASON = "money-request";

// A period read backwards: `from` after `to`, told at `to`.
export const periodIssues = (
  from: Date | null | undefined,
  to: Date | null | undefined,
): FieldIssue[] =>
  from && to && from.getTime() > to.getTime()
    ? [{ path: "to", code: "validation.errors.out-of-range" }]
    : [];

// The start score, and what moves it (spec §5.13). Facts the rule reads, each
// a count except the account's age in days.
export const TRUST_START = 50;
const AGE_POINTS_MAX = 10;
const DAYS_PER_AGE_POINT = 30;
const HANDOVER_POINTS = 5;
const HANDOVER_POINTS_MAX = 20;
const REVIEW_SWING = 10;
const UPHELD_REPORT_PENALTY = 15;
const FAILED_PROOF_PENALTY = 10;
const SUSPENSION_PENALTY = 20;

export interface TrustFacts {
  ageDays: number;
  handovers: number;
  failedProofs: number;
  upheldReports: number;
  suspensions: number;
  reviewCount: number;
  reviewStars: number;
}

// The 0 to 100 trust score: the start, plus a point for each month the phone
// has held an account (10 at most), 5 for each confirmed handover (20 at most)
// and up to 10 either way from the average of the stars received (3 is
// neutral), minus 15 for each upheld report, 10 for each failed proof and 20
// for each suspension. Pure: recomputed from the facts after each event.
export function trustScoreOf(facts: TrustFacts): number {
  const age = Math.min(
    AGE_POINTS_MAX,
    Math.floor(Math.max(0, facts.ageDays) / DAYS_PER_AGE_POINT),
  );
  const handovers = Math.min(
    HANDOVER_POINTS_MAX,
    HANDOVER_POINTS * facts.handovers,
  );
  const reviews =
    facts.reviewCount === 0
      ? 0
      : Math.round(
          ((facts.reviewStars / facts.reviewCount - 3) / 2) * REVIEW_SWING,
        );
  const score =
    TRUST_START +
    age +
    handovers +
    reviews -
    UPHELD_REPORT_PENALTY * facts.upheldReports -
    FAILED_PROOF_PENALTY * facts.failedProofs -
    SUSPENSION_PENALTY * facts.suspensions;
  return Math.max(0, Math.min(100, score));
}

// The refusal of a reason that is empty or too long, on `path`.
export function reasonIssues(
  path: string,
  reason: string | null | undefined,
  max = REASON_MAX,
): FieldIssue[] {
  const length = reason?.trim().length ?? 0;
  if (length === 0 || length > max) {
    return [{ path, code: "validation.errors.invalid" }];
  }
  return [];
}

// The refusal of a note that is too long (a note is optional).
export function noteIssues(
  path: string,
  note: string | null | undefined,
): FieldIssue[] {
  return (note?.trim().length ?? 0) > NOTE_MAX
    ? [{ path, code: "validation.errors.invalid" }]
    : [];
}
