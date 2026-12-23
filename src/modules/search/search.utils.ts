import { searchFilter, searchWords } from "@softistx/mongo/search";
import { distanceM, type GeoPoint } from "@/modules/config";
import { cityKeyOf, dayOfString, type ListingKind } from "@/modules/listings";

// A query reaches its first 500 results at most (the cap of the cursor), reads
// 2 000 candidates to put them in order of distance, and the map reads 5 000
// points to cluster; a bigger answer is cut and said so (`truncated`).
export const MAX_DEPTH = 500;
export const NEAR_SCAN = 2_000;
export const MAP_SCAN = 5_000;
export const MAP_MAX = 500;

const EARTH_RADIUS_M = 6_371_008.8;

// What a visitor narrows by (the GraphQL `ListingFilter`, as the resolver gets it).
export interface SearchFilter {
  text?: string | null | undefined;
  kind?: ListingKind | null | undefined;
  categoryKey?: string | null | undefined;
  documentType?: string | null | undefined;
  city?: string | null | undefined;
  dateFrom?: string | null | undefined;
  dateTo?: string | null | undefined;
  near?: { point: GeoPoint; radiusM: number } | null | undefined;
}

// The filter of the stored documents a search matches. Only `OPEN` listings
// not past their date, the words of `searchWords` (folded from `searchText`,
// which holds nothing a visitor may not read; each typed word matches inside a
// stored word, in any order, 4 words at most), the town folded, the days, and the stored `geo`
// (blurred) for "around me": the exact point is never queried. `without` leaves
// out the chip whose own count is being taken.
export function matchOf(
  filter: SearchFilter,
  now: Date,
  without?: "kind" | "categoryKey",
) {
  const match: Record<string, unknown> = {
    status: "OPEN",
    expiresAt: { $gt: now },
  };
  Object.assign(match, searchFilter(filter.text ?? ""));
  if (filter.kind && without !== "kind") match["kind"] = filter.kind;
  if (filter.categoryKey && without !== "categoryKey") {
    match["categoryKey"] = filter.categoryKey;
  }
  if (filter.documentType) match["documentType"] = filter.documentType;
  const cityKey = cityKeyOf(filter.city);
  if (cityKey !== null) match["cityKey"] = cityKey;
  if (filter.dateFrom || filter.dateTo) {
    match["date"] = {
      ...(filter.dateFrom && { $gte: dayOfString(filter.dateFrom) }),
      ...(filter.dateTo && { $lte: dayOfString(filter.dateTo) }),
    };
  }
  if (filter.near) {
    const { point, radiusM } = filter.near;
    match["geo"] = {
      $geoWithin: {
        $centerSphere: [
          [point.longitude, point.latitude],
          radiusM / EARTH_RADIUS_M,
        ],
      },
    };
  }
  return match;
}

// What a visitor narrows the towns by.
export interface TownsFilter {
  text?: string | null | undefined;
  countryCode?: string | null | undefined;
}

// The towns of the listings a search finds (`matchOf`), one row per folded name
// (`cityKey`, which an ID document never has): the spelling most of them use,
// and how many they are. Most listings first, then by folded name.
export function townsPipeline(
  { text, countryCode }: TownsFilter,
  now: Date,
  first: number,
) {
  const match = {
    ...matchOf({}, now),
    cityKey: { $ne: null },
    ...(countryCode && { countryCode }),
    // Each typed word anywhere inside the name, accents and ligatures folded.
    ...(text && {
      $and: [searchFilter(text, { field: "cityKey", mode: "raw" })],
    }),
  };
  return [
    { $match: match },
    {
      $group: {
        _id: { key: "$cityKey", name: "$place.city" },
        count: { $sum: 1 },
      },
    },
    { $sort: { count: -1 as const, "_id.name": 1 as const } },
    {
      $group: {
        _id: "$_id.key",
        name: { $first: "$_id.name" },
        count: { $sum: "$count" },
      },
    },
    { $sort: { count: -1 as const, _id: 1 as const } },
    { $limit: first },
    { $project: { _id: 0, name: 1, count: 1 } },
  ];
}

// How well a typed text fits the stored words of a listing, for the relevance
// order: each typed word (folded, the first 4) scores its best stored word, 3
// for the same word, 2 for one it begins, 1 for one it is inside; the sum.
export function wordScore(typed: string, words: readonly string[]): number {
  let total = 0;
  for (const word of searchWords(typed).slice(0, 4)) {
    let best = 0;
    for (const stored of words) {
      if (stored === word) best = 3;
      else if (best < 2 && stored.startsWith(word)) best = 2;
      else if (best < 1 && stored.includes(word)) best = 1;
      if (best === 3) break;
    }
    total += best;
  }
  return total;
}

// The distance of a stored (blurred) point from the `near` of a filter.
export const distanceFrom = (
  near: NonNullable<SearchFilter["near"]>,
  geo: { coordinates: readonly [number, number] },
) =>
  distanceM(near.point, {
    latitude: geo.coordinates[1],
    longitude: geo.coordinates[0],
  });

// An opaque cursor: the offset of the next page.
export const encodeCursor = (offset: number) =>
  Buffer.from(JSON.stringify({ o: offset })).toString("base64url");

// The offset a cursor names, or undefined for one this query never gave.
export function decodeCursor(after: string | null | undefined) {
  if (after === null || after === undefined) return 0;
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(after, "base64url").toString(),
    );
    const offset = (parsed as { o?: unknown } | null)?.o;
    return Number.isInteger(offset) &&
      (offset as number) >= 0 &&
      (offset as number) <= MAX_DEPTH
      ? (offset as number)
      : undefined;
  } catch {
    return undefined;
  }
}
