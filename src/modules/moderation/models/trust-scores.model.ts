import { defineCollection, id } from "@softistx/mongo";
import { z } from "zod";
import { accountId } from "@/shared/actors";

// The trust of an account (spec §5.13), owned by rouvix: the counters of what
// moved it, moved by atomic increments, and the 0 to 100 `score` recomputed
// from them (and the account's age) after each. An account with no document
// stands at the start score. Never returned but as the account's own score.
export const trustScores = defineCollection({
  name: "trustScores",
  schema: z.object({
    _id: id(),
    accountId,
    handovers: z.number().int().min(0).default(0),
    failedProofs: z.number().int().min(0).default(0),
    upheldReports: z.number().int().min(0).default(0),
    suspensions: z.number().int().min(0).default(0),
    reviewCount: z.number().int().min(0).default(0),
    reviewStars: z.number().int().min(0).default(0),
    score: z.number().int().min(0).max(100).default(50),
  }),
  timestamps: true,
  indexes: [
    { key: { accountId: 1 }, name: "trust_scores_account", unique: true },
  ],
});
