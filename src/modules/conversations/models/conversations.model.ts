import { defineCollection, id } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "@/shared/actors";

export const conversationStatus = z.enum(["OPEN", "BLOCKED"]);
export type ConversationStatus = z.infer<typeof conversationStatus>;

// The chat of one accepted claim (spec §5.10): the finder (whoever accepted,
// the author or an agent of the organisation, whose colleagues share it
// through `orgId`) and the claimant. Platform data
// keyed by the two accounts; neither side ever reads the other's id or phone,
// only a display name. `messageCount` is moved by an atomic increment that
// also checks the conversation is open, so a blocked conversation takes no
// message whatever the races.
export const conversations = defineCollection({
  name: "conversations",
  schema: z.object({
    _id: id(),
    listingId: id(),
    claimId: id(),
    finderId: accountId,
    claimantId: accountId,
    // The organisation whose register the listing is in, when it is: every
    // active agent of it is on the finder side (spec §5.12), `finderId` being
    // the agent who accepted the claim.
    orgId: id().nullable().default(null),
    status: conversationStatus.default("OPEN"),
    blockedBy: accountId.nullable().default(null),
    messageCount: z.number().int().min(0).default(0),
    lastMessageAt: z.date().nullable().default(null),
    // When the retention job deleted the messages (90 days after the listing
    // closed, unless a report was open); null until then.
    purgedAt: z.date().nullable().default(null),
  }),
  timestamps: true,
  actors,
  indexes: [
    // One conversation per accepted claim, whatever the races.
    { key: { claimId: 1 }, name: "conversations_claim", unique: true },
    { key: { finderId: 1, updatedAt: -1 }, name: "conversations_finder" },
    { key: { claimantId: 1, updatedAt: -1 }, name: "conversations_claimant" },
    { key: { listingId: 1 }, name: "conversations_listing" },
    {
      key: { orgId: 1, updatedAt: -1 },
      name: "conversations_org",
      partialFilterExpression: { orgId: { $type: "objectId" } },
    },
  ],
});
