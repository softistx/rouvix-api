import type { ReadDocumentOf } from "@softistx/mongo";
import { ObjectId } from "mongodb";
import type { AppMongo } from "@/config/db";
import type { Now } from "@/shared/dates";
import { invalidInput, unavailable } from "@/shared/errors";
import { toConnection } from "@/shared/pagination";
import { quietly } from "@/shared/quietly";
import type { auditLog } from "../models";
import { periodIssues } from "../moderation.rules";
import {
  type AuditFilter,
  auditQuery,
  type PageRequest,
} from "../moderation.utils";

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
export type AuditWriter = Pick<AuditLog, "record" | "recordRead">;

// The append-only audit log (spec §5.13). It has `append`, which adds one
// entry, and the reads; no method updates or deletes an entry, and its spec
// keeps the source so. `record` is `append` for the side effects that follow
// a main write: a failure is logged, never thrown. `recordRead` is the one
// that fails closed.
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
    return quietly(`moderation audit ${entry.action}`, () =>
      this.append(entry),
    );
  }

  // The entry of a sensitive read (a selfie, an ID photo, an organisation
  // document, a reported message): it fails closed. When the line cannot be written
  // the read is refused (503), since a read nobody can account for is worse
  // than a read that waits.
  async recordRead(entry: AuditEntry) {
    try {
      await this.append(entry);
    } catch (error) {
      console.error(`audit ${entry.action} failed`, error);
      throw unavailable();
    }
  }

  // The newest entries first, for the moderators, narrowed by `narrow`.
  async list(page: PageRequest, narrow: AuditFilter) {
    const issues = periodIssues(narrow.from, narrow.to);
    if (issues.length > 0) throw invalidInput(issues);
    const filter = auditQuery(narrow);
    const [items, total] = await Promise.all([
      this.mongo.db.auditLog.paginateByCursor({
        filter,
        limit: page.first,
        after: page.after ?? null,
        orderBy: "createdAt",
        direction: "desc",
      }),
      this.mongo.db.auditLog.count(filter),
    ]);
    return toConnection(page.after, items, total);
  }
}
