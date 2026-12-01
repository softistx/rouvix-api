import type { ReadDocumentOf } from "@softistx/mongo";
import { ObjectId } from "mongodb";
import type { AppMongo } from "@/config/db";
import type { Now } from "@/shared/dates";
import { toConnection } from "@/shared/pagination";
import type { auditLog } from "../models";
import { type PageRequest, quietly } from "../moderation.utils";

export type AuditDocument = ReadDocumentOf<typeof auditLog>;

// What an entry says: who (`actorId`), what (`action`, a dotted word such as
// `account.suspend`), to what (`targetType`, `targetId`) and a short `detail`.
export interface AuditEntry {
  actorId: string;
  action: string;
  targetType: string;
  targetId?: string | null;
  detail?: string | null;
}

// What the other modules are given to write the log with: a record that
// never throws.
export type AuditWriter = Pick<AuditLog, "record">;

// The append-only audit log (spec §5.13). It has `append`, which adds one
// entry, and the reads; no method updates or deletes an entry, and its spec
// keeps the source so. `record` is `append` for the side effects that follow
// a main write: a failure is logged, never thrown.
export class AuditLog {
  constructor(
    private readonly mongo: AppMongo,
    private readonly now: Now,
  ) {}

  async append(entry: AuditEntry) {
    const now = this.now();
    await this.mongo.db.auditLog.raw.insertOne({
      _id: new ObjectId(),
      actorId: entry.actorId,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId ?? null,
      detail: entry.detail ?? null,
      createdAt: now,
      updatedAt: now,
    });
  }

  record(entry: AuditEntry) {
    return quietly(`audit ${entry.action}`, () => this.append(entry));
  }

  // The newest entries first, for the moderators.
  async list(page: PageRequest) {
    const [items, total] = await Promise.all([
      this.mongo.db.auditLog.paginateByCursor({
        filter: {},
        limit: page.first,
        after: page.after ?? null,
        orderBy: "createdAt",
        direction: "desc",
      }),
      this.mongo.db.auditLog.count({}),
    ]);
    return toConnection(page.after, items, total);
  }
}
