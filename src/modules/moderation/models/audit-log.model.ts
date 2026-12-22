import { defineCollection, id } from "@softistx/mongo";
import { z } from "zod";
import { accountId } from "@/shared/actors";

// The audit log (spec §5.13), append-only: who did what to what, and when
// (`createdAt`). Moderation and platform-admin actions, register changes, and
// every read of a selfie, an ID document or an organisation document. Written
// by `AuditLog.append` only: the service has no update and no delete, and
// `audit-log.service.spec.ts` keeps the source so. Read by moderators only. A
// `detail` is a short word (a reason, a status), never personal data.
export const auditLog = defineCollection({
  name: "auditLog",
  schema: z.object({
    _id: id(),
    actorId: accountId,
    action: z.string().min(1).max(64),
    targetType: z.string().min(1).max(32),
    targetId: z.string().max(128).nullable().default(null),
    detail: z.string().max(500).nullable().default(null),
  }),
  timestamps: true,
  // One per filter of the log's read, each already in its order (newest
  // first): one actor's lines, one action, one record's history, one kind of
  // record. A period alone is served by `audit_log_recent`.
  indexes: [
    { key: { createdAt: -1 }, name: "audit_log_recent" },
    { key: { actorId: 1, createdAt: -1 }, name: "audit_log_actor" },
    { key: { action: 1, createdAt: -1 }, name: "audit_log_action" },
    { key: { targetId: 1, createdAt: -1 }, name: "audit_log_target" },
    { key: { targetType: 1, createdAt: -1 }, name: "audit_log_target_type" },
  ],
});
