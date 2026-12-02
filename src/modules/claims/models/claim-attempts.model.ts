import { defineCollection, id } from "@softistx/mongo";
import { z } from "zod";
import { accountId } from "@/shared/actors";

// The proofs one account has tried on one listing (spec §5.9): the count of
// the last-four comparisons made, moved by an atomic increment BEFORE the
// comparison, so parallel guesses are counted one by one and no more than the
// allowed number of them is ever compared (written with the driver's own
// upsert, which a patch cannot say). A comparison that matched is given
// back. Never read by a resolver: the number is the lock, not an answer.
export const claimAttempts = defineCollection({
  name: "claimAttempts",
  schema: z.object({
    _id: id(),
    claimantId: accountId,
    listingId: id(),
    count: z.number().int().min(0).default(0),
  }),
  timestamps: true,
  indexes: [
    {
      key: { claimantId: 1, listingId: 1 },
      name: "claim_attempts_pair",
      unique: true,
    },
  ],
});
