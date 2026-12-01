// Small pure helpers of the matching rules: no storage, no clock.

const EARTH_RADIUS_M = 6_371_008.8;

// The words of a text, 3 letters or more, accents and case folded: what the
// words' overlap of two texts counts.
export const wordsOf = (text: string): Set<string> =>
  new Set(
    text
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length >= 3),
  );

// The overlap of two word sets, 0 to 1 (Dice: twice the shared words over
// both sizes); null when either is empty, so nothing is compared.
export function overlap(a: ReadonlySet<string>, b: ReadonlySet<string>) {
  if (a.size === 0 || b.size === 0) return null;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  return (2 * shared) / (a.size + b.size);
}

export const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

export const round3 = (value: number) => Math.round(value * 1000) / 1000;

// A search radius, in metres, as the angle MongoDB's `$centerSphere` takes.
export const radians = (metres: number) => metres / EARTH_RADIUS_M;

// The mean of what was compared; null when nothing was.
export function mean(values: readonly (number | null)[]) {
  const given = values.filter((value): value is number => value !== null);
  return given.length === 0
    ? null
    : given.reduce((sum, value) => sum + value, 0) / given.length;
}

export const sameFolded = (a: string, b: string) =>
  [...wordsOf(a)].sort().join(" ") === [...wordsOf(b)].sort().join(" ");

// The filter of the listings a published one is matched against (spec §6): the
// other kind, open, another author's, the same country, category and document
// type, and the days that may fit (found on or after lost minus two days). A
// lost listing also narrows by its loss area on the stored, blurred `geo` (with
// room for the blur); the exact distance is checked by the rules. An ID
// document also finds the one whose keyed number hash is equal, wherever and
// whenever it was found.
export function candidateFilter(
  listing: {
    kind: "LOST" | "FOUND";
    authorId: string;
    countryCode: string;
    categoryKey: string;
    documentType: string | null;
    date: Date;
    place: {
      point: { coordinates: readonly [number, number] };
      radiusM: number | null;
    };
    idNumberHash: string | null;
  },
  limits: { slackMs: number; marginM: number; blurM: number },
): Record<string, unknown> {
  const lost = listing.kind === "LOST";
  const base = {
    kind: lost ? "FOUND" : "LOST",
    status: "OPEN",
    authorId: { $ne: listing.authorId },
  };
  const structured: Record<string, unknown> = {
    ...base,
    countryCode: listing.countryCode,
    categoryKey: listing.categoryKey,
    documentType: listing.documentType,
    date: lost
      ? { $gte: new Date(listing.date.getTime() - limits.slackMs) }
      : { $lte: new Date(listing.date.getTime() + limits.slackMs) },
  };
  if (lost) {
    structured["geo"] = {
      $geoWithin: {
        $centerSphere: [
          [...listing.place.point.coordinates],
          radians((listing.place.radiusM ?? 0) + limits.marginM + limits.blurM),
        ],
      },
    };
  }
  return listing.documentType !== null && listing.idNumberHash !== null
    ? {
        $or: [
          structured,
          {
            ...base,
            documentType: listing.documentType,
            idNumberHash: listing.idNumberHash,
          },
        ],
      }
    : structured;
}
