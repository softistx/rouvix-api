import { defineCollection, id } from "@softistx/mongo";
import { z } from "zod";
import { accountId } from "@/shared/actors";

export const reportReason = z.enum(["money-request", "user"]);
export type ReportReason = z.infer<typeof reportReason>;
export const reportSource = z.enum(["auto", "user"]);
export type ReportSource = z.infer<typeof reportSource>;

// A report on a message (spec §5.10): opened by the rules (a money request, no
// reporter) or by the other side of the conversation. Owned by conversations;
// the moderation module (#12) reads it. Never read by a resolver: a reporter is
// not shown who was reported, nor the other way round.
export const messageReports = defineCollection({
  name: "messageReports",
  schema: z.object({
    _id: id(),
    conversationId: id(),
    messageId: id(),
    reason: reportReason,
    source: reportSource,
    reporterId: accountId.nullable().default(null),
    reportedId: accountId,
  }),
  timestamps: true,
  indexes: [
    { key: { conversationId: 1, createdAt: -1 }, name: "message_reports_chat" },
    // One automatic report per message, one report per reporter and message.
    {
      key: { messageId: 1, source: 1, reporterId: 1 },
      name: "message_reports_once",
      unique: true,
    },
  ],
});
