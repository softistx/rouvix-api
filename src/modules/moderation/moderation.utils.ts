import { ObjectId } from "mongodb";
import { TRUST_START } from "./moderation.rules";

// Whether `value` is the hex text of an ObjectId (a listing, a message, an
// organisation); anything else names nothing.
export const isObjectIdText = (value: string) =>
  /^[0-9a-f]{24}$/i.test(value) && ObjectId.isValid(value);

// What `moderators` returns: the account's id, the account read on demand
// (`Moderator.account`).
export type ModeratorRef = { id: string };

// The page of a queue as `{ first, after }`.
export type PageRequest = { first: number; after: string | null | undefined };

// What narrows a read of the audit log; `from` is included, `to` excluded.
export interface AuditFilter {
  actorId?: string | null | undefined;
  action?: string | null | undefined;
  targetType?: string | null | undefined;
  targetId?: string | null | undefined;
  from?: Date | null | undefined;
  to?: Date | null | undefined;
}

// The store's filter of those: only what was given.
export function auditQuery({ from, to, ...equals }: AuditFilter) {
  const given = Object.fromEntries(
    Object.entries(equals).filter(([, value]) => value != null),
  );
  const createdAt = {
    ...(from ? { $gte: from } : {}),
    ...(to ? { $lt: to } : {}),
  };
  return from || to ? { ...given, createdAt } : given;
}

// Runs a change, then notes it in the audit log: the entry is written after
// the change stood, and its failure never undoes it (`record` logs it).
export async function audited<T>(
  audit: {
    record(entry: {
      actorId: string;
      action: string;
      targetType: string;
      targetId: string;
      detail?: string | null;
    }): Promise<unknown>;
  },
  entry: {
    actorId: string;
    action: string;
    targetType: string;
    detail?: string | null;
  },
  targetOf: (result: T) => string,
  run: () => Promise<T>,
) {
  const result = await run();
  await audit.record({ ...entry, targetId: targetOf(result) });
  return result;
}

// The fields a first document needs besides the counter `$inc` creates: the
// validator wants every one, an upsert has no defaults.
export const firstCounters = (inc: Record<string, number>) =>
  Object.fromEntries(
    [
      ["handovers", 0],
      ["failedProofs", 0],
      ["upheldReports", 0],
      ["suspensions", 0],
      ["reviewCount", 0],
      ["reviewStars", 0],
      ["score", TRUST_START],
    ].filter(([key]) => !((key as string) in inc)),
  );
