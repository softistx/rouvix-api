import { defineCollection, id } from "@softistx/mongo";
import { z } from "zod";

// Why a pair scored: the parts of the score that weighed in (at least half
// of it), and the number when an ID document's keyed hash was equal.
export const matchReason = z.enum([
  "ID_NUMBER",
  "CATEGORY",
  "PLACE",
  "DATE",
  "TEXT",
  "ATTRIBUTES",
]);
export type MatchReason = z.infer<typeof matchReason>;

// What one side of a match did with it: each listing (so each author, and an
// organisation's agents) keeps its own, one side dismissing never hides the
// match from the other.
export const sideStatus = z.enum(["NEW", "SEEN", "DISMISSED"]);
export type SideStatus = z.infer<typeof sideStatus>;

// A lost listing and a found one that scored past the threshold (spec §6).
// Platform data, written by the matching job for any author, so it stamps no
// actor. It holds ids and a score and nothing of either listing: the other
// side is read through the listings' own masked view. `notifiedAt` is null
// from the insert until both authors were told: the unique pair keeps a re-run
// from recording it twice, `notifiedAt` from telling twice, and a pair still
// null is told again by the next run.
export const matches = defineCollection({
  name: "matches",
  schema: z.object({
    _id: id(),
    lostId: id(),
    foundId: id(),
    score: z.number().min(0).max(1),
    reasons: z.array(matchReason).max(6),
    lost: sideStatus.default("NEW"),
    found: sideStatus.default("NEW"),
    claimedAt: z.date().nullable().default(null),
    notifiedAt: z.date().nullable().default(null),
  }),
  timestamps: true,
  indexes: [
    { key: { lostId: 1, foundId: 1 }, name: "matches_pair", unique: true },
    { key: { lostId: 1, score: -1 }, name: "matches_lost" },
    { key: { foundId: 1, score: -1 }, name: "matches_found" },
  ],
});
