import { ObjectId } from "mongodb";
import type { AppMongo } from "@/config/db";
import type { Now } from "@/shared/dates";
import { isDuplicate } from "@/shared/duplicate-key";
import type { ReportReason } from "../models";

// The reports on messages (spec §5.10), written in the `messageReports`
// collection that conversations own and moderation (#12) reads. One automatic
// report per message and one per reporter and message: a second is the first,
// whatever the races (the unique index).
export class ConversationReports {
  constructor(
    private readonly mongo: AppMongo,
    private readonly now: Now,
  ) {}

  // The rules matched a money request: opened with no reporter.
  automatic(message: {
    _id: ObjectId;
    conversationId: ObjectId;
    senderId: string;
  }) {
    return this.record({
      message,
      reason: "money-request",
      source: "auto",
      reporterId: null,
    });
  }

  // The other side reports the message.
  byUser(
    message: { _id: ObjectId; conversationId: ObjectId; senderId: string },
    reporterId: string,
  ) {
    return this.record({ message, reason: "user", source: "user", reporterId });
  }

  private async record(report: {
    message: { _id: ObjectId; conversationId: ObjectId; senderId: string };
    reason: ReportReason;
    source: "auto" | "user";
    reporterId: string | null;
  }) {
    const now = this.now();
    try {
      await this.mongo.db.messageReports.raw.insertOne({
        _id: new ObjectId(),
        conversationId: report.message.conversationId,
        messageId: report.message._id,
        reason: report.reason,
        source: report.source,
        reporterId: report.reporterId,
        reportedId: report.message.senderId,
        createdAt: now,
        updatedAt: now,
      });
      return true;
    } catch (error) {
      if (isDuplicate(error)) return false;
      throw error;
    }
  }
}
