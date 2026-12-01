import { defineCollection, id } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "@/shared/actors";

export const handoverStatus = z.enum(["PROPOSED", "AGREED", "CONFIRMED"]);
export type HandoverStatus = z.infer<typeof handoverStatus>;

// The handover of one conversation's item (spec §5.11): the finder proposes a
// safe place and a time, the claimant accepts and gets a six-digit code, the
// finder confirms with it. Only a keyed hash of the code is stored
// (`codeHash`, set when the claimant accepts); the code itself is shown once.
// Every state change is one conditional write on the status it leaves, so a
// double confirm or a double accept is refused whatever the races. Platform
// data keyed by the two accounts.
export const handovers = defineCollection({
  name: "handovers",
  schema: z.object({
    _id: id(),
    conversationId: id(),
    listingId: id(),
    claimId: id(),
    finderId: accountId,
    claimantId: accountId,
    // The organisation of the conversation, copied from it: its agents are on
    // the finder side (propose, confirm, review).
    orgId: id().nullable().default(null),
    status: handoverStatus,
    // The place copied from the safe place when it was proposed, so a later
    // edit of the place does not move an agreed handover.
    safePlaceId: id(),
    placeName: z.string().trim().min(1).max(160),
    placeCity: z.string().trim().min(1).max(120),
    at: z.date(),
    codeHash: z.string().length(64).nullable().default(null),
    agreedAt: z.date().nullable().default(null),
    confirmedAt: z.date().nullable().default(null),
  }),
  timestamps: true,
  actors,
  indexes: [
    // One handover per conversation, whatever the races.
    {
      key: { conversationId: 1 },
      name: "handovers_conversation",
      unique: true,
    },
    { key: { finderId: 1, status: 1 }, name: "handovers_finder" },
    { key: { listingId: 1 }, name: "handovers_listing" },
    {
      key: { orgId: 1, status: 1 },
      name: "handovers_org",
      partialFilterExpression: { orgId: { $type: "objectId" } },
    },
  ],
});
