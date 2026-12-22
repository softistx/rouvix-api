import { defineCollection, id } from "@softistx/mongo";
import { z } from "zod";
import { accountId } from "@/shared/actors";

export const reportTarget = z.enum([
  "LISTING",
  "MESSAGE",
  "ACCOUNT",
  "ORGANISATION",
]);
export type ReportTarget = z.infer<typeof reportTarget>;

export const reportStatus = z.enum(["OPEN", "ACTIONED", "DISMISSED"]);
export type ReportStatus = z.infer<typeof reportStatus>;

// A report to the moderators (spec §5.13): on a listing, a message, an account
// or an organisation, by an account (`reporterId`) or by the rules (`auto`, no
// reporter: a money request). `targetId` is the target's id as text (an
// ObjectId's hex, or an account's UUID). `reportedId` is the account behind the
// target, when there is one (a listing's author, a message's sender, the
// account itself). The one store of the moderator queue: the message reports
// of the chat (spec §5.10) are written here too. Moderators read it, nobody
// else: a reporter is never shown who was reported, nor the other way round.
// A state change is one conditional write on `status: OPEN`.
export const reports = defineCollection({
  name: "reports",
  schema: z.object({
    _id: id(),
    target: reportTarget,
    targetId: z.string().min(1).max(64),
    reason: z.string().trim().min(1).max(500),
    reporterId: accountId.nullable().default(null),
    reportedId: accountId.nullable().default(null),
    // The organisation the target belongs to (an organisation, an
    // organisation's listing): its agents never decide the report.
    orgId: id().nullable().default(null),
    auto: z.boolean().default(false),
    conversationId: id().nullable().default(null),
    status: reportStatus.default("OPEN"),
    handledBy: accountId.nullable().default(null),
    handledAt: z.date().nullable().default(null),
    note: z.string().trim().max(1000).nullable().default(null),
  }),
  timestamps: true,
  indexes: [
    { key: { status: 1, createdAt: 1 }, name: "reports_queue" },
    // The queue narrowed to one kind of target, in the queue's order.
    {
      key: { status: 1, target: 1, createdAt: 1 },
      name: "reports_queue_target",
    },
    { key: { target: 1, targetId: 1, status: 1 }, name: "reports_target" },
    // One open report per reporter and target: a second is the first.
    {
      key: { reporterId: 1, target: 1, targetId: 1 },
      name: "reports_one_open",
      unique: true,
      partialFilterExpression: {
        status: "OPEN",
        reporterId: { $type: "string" },
      },
    },
    // One automatic report per target (a message flagged by the rules).
    {
      key: { target: 1, targetId: 1 },
      name: "reports_one_auto",
      unique: true,
      partialFilterExpression: { auto: true },
    },
  ],
});
