import { defineCollection, id } from "@softistx/mongo";
import { z } from "zod";
import { accountId } from "@/shared/actors";

export const MAX_MESSAGE_CHARS = 1000;

// One message of a conversation. `flagged` is set when the money-request rules
// matched: the message is delivered, and the other side is warned. The sender
// is never shown to a client as an id (a message reads `mine`).
export const messages = defineCollection({
  name: "messages",
  schema: z.object({
    _id: id(),
    conversationId: id(),
    senderId: accountId,
    text: z.string().trim().max(MAX_MESSAGE_CHARS).default(""),
    photoKey: z.uuid().nullable().default(null),
    flagged: z.boolean().default(false),
    // The organisation a message was sent for, by one of its agents: set when
    // the sender was on the finder side of an organisation's conversation, so
    // every agent of it reads the message as its own (`mine`).
    asOrgId: id().nullable().default(null),
    // The reads of the photo, the last fifty (spec §8: a photo's reads are
    // audited).
    photoViews: z
      .array(z.object({ accountId, at: z.date() }))
      .max(50)
      .default([]),
  }),
  timestamps: true,
  indexes: [
    { key: { conversationId: 1, _id: -1 }, name: "messages_conversation" },
    // Unique: a chat photo is on one message, whatever the races.
    {
      key: { photoKey: 1 },
      name: "messages_photo",
      unique: true,
      partialFilterExpression: { photoKey: { $type: "string" } },
    },
  ],
});
