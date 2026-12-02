import { defineCollection, id } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "@/shared/actors";

export const claimStatus = z.enum([
  "PENDING",
  "PROOF_FAILED",
  "ACCEPTED",
  "REJECTED",
  "WITHDRAWN",
  "EXPIRED",
]);
export type ClaimStatus = z.infer<typeof claimStatus>;

// A claim on a found listing (spec §5.9): its claimant's answers to the
// finder's questions and, on an ID document, the proof that the digits matched
// (`digitsMatched`: null when the document could not be checked, never the
// digits themselves) and the key of a private selfie. Platform data, the
// claimant's own (`claimantId`); the finder reads it through the listing it
// edits. The selfie is read by the listing's editors only, once the digits
// matched, each read noted in `selfieViews` (the last fifty), and deleted when
// the claim is settled or the listing closes.
export const claims = defineCollection({
  name: "claims",
  schema: z.object({
    _id: id(),
    listingId: id(),
    claimantId: accountId,
    status: claimStatus,
    answers: z
      .array(
        z.object({
          prompt: z.string().trim().min(1).max(200),
          answer: z.string().trim().min(1).max(100),
        }),
      )
      .max(3),
    digitsMatched: z.boolean().nullable().default(null),
    selfieKey: z.uuid().nullable().default(null),
    selfieViews: z
      .array(z.object({ accountId, at: z.date() }))
      .max(50)
      .default([]),
    decidedAt: z.date().nullable().default(null),
    // Who decided it (the finder, or an agent of the listing's organisation).
    decidedBy: accountId.nullable().default(null),
  }),
  timestamps: true,
  actors,
  indexes: [
    { key: { claimantId: 1, status: 1 }, name: "claims_claimant" },
    { key: { claimantId: 1, createdAt: -1 }, name: "claims_claimant_day" },
    { key: { listingId: 1, createdAt: -1 }, name: "claims_listing" },
    { key: { selfieKey: 1 }, name: "claims_selfie" },
    { key: { decidedBy: 1, status: 1 }, name: "claims_decider" },
    // Unique: an account has one claim waiting or accepted per listing,
    // whatever the races.
    {
      key: { claimantId: 1, listingId: 1 },
      name: "claims_live_pair",
      unique: true,
      partialFilterExpression: { status: { $in: ["PENDING", "ACCEPTED"] } },
    },
  ],
});
