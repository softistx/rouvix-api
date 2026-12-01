import { defineMigration } from "@softistx/mongo/migrations";
import { deleteCreatedDocuments, inSession } from "./kit";

export const id = "2026-12-06-reports-from-message-reports";

// The moderator queue is one store, `reports` (spec §5.13). The message reports
// the chat recorded before it (`messageReports`, spec §5.10) are copied into it
// as reports on a MESSAGE, open, under the same `_id`, so a second run changes
// nothing (`$setOnInsert`) and `messageReports` stays as it was: the data only
// grows. `down` deletes exactly the copies, by id.
type Row = {
  _id: unknown;
  messageId: { toHexString(): string };
  conversationId: unknown;
  reason: string;
  source: string;
  reporterId: string | null;
  reportedId: string;
  createdAt: Date;
  updatedAt: Date;
};

export const reportsFromMessageReports = defineMigration({
  id,
  async up({ db, session }) {
    const ctx = { db, session, migration: id };
    const rows = await db
      .collection<Row>("messageReports")
      .find({}, inSession(ctx))
      .toArray();
    if (rows.length === 0) return;
    await db.collection("reports").bulkWrite(
      rows.map((row) => ({
        updateOne: {
          filter: { _id: row._id } as never,
          update: {
            $setOnInsert: {
              target: "MESSAGE",
              targetId: row.messageId.toHexString(),
              reason: row.reason,
              reporterId: row.reporterId,
              reportedId: row.reportedId,
              orgId: null,
              auto: row.source === "auto",
              conversationId: row.conversationId,
              status: "OPEN",
              handledBy: null,
              handledAt: null,
              note: null,
              createdAt: row.createdAt,
              updatedAt: row.updatedAt,
              version: 0,
              createdBy: "00000000-0000-7000-8000-000000000000",
              updatedBy: "00000000-0000-7000-8000-000000000000",
              deletedBy: null,
            },
          },
          upsert: true,
        },
      })),
      inSession(ctx),
    );
  },
  async down({ db, session }) {
    const ctx = { db, session, migration: id };
    const rows = await db
      .collection<{ _id: never }>("messageReports")
      .find({}, inSession(ctx))
      .toArray();
    await deleteCreatedDocuments(
      ctx,
      "reports",
      rows.map((row) => row._id as never),
    );
  },
});
