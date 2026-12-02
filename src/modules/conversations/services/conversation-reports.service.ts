import type { ObjectId } from "mongodb";
import type { ReportReason } from "../models";

// What the moderation module's store takes of a report on a message: the
// moderators' one queue (spec §5.13). Conversations never write its
// collection; they hand the report over through this port.
export interface MessageReportSink {
  record(report: {
    target: "MESSAGE";
    targetId: string;
    reason: string;
    reporterId: string | null;
    reportedId: string | null;
    auto: boolean;
    conversationId: ObjectId;
  }): Promise<boolean>;
}

// The reports on messages (spec §5.10), handed to the moderators' queue. One
// automatic report per message and one per reporter and message: a second is
// the first, whatever the races (the unique indexes of the queue).
export class ConversationReports {
  constructor(private readonly sink: MessageReportSink) {}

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

  private record(report: {
    message: { _id: ObjectId; conversationId: ObjectId; senderId: string };
    reason: ReportReason;
    source: "auto" | "user";
    reporterId: string | null;
  }) {
    return this.sink.record({
      target: "MESSAGE",
      targetId: report.message._id.toHexString(),
      reason: report.reason,
      reporterId: report.reporterId,
      reportedId: report.message.senderId,
      auto: report.source === "auto",
      conversationId: report.message.conversationId,
    });
  }
}
