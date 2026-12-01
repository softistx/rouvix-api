import { ConflictError } from "@softistx/mongo";
import { defineCodes } from "@/i18n/define-codes";
import { fail } from "@/shared/errors";
import { locked as lock } from "@/shared/locked";

// The codes the module answers with (`register.errors.<slug>`): the inventory
// `ErrorCode` (src/i18n/codes.ts) gathers. Their messages are translations in
// the database (src/migrations), CONTEXT.md lists them.
export const codes = defineCodes("register", [
  "entry-not-found",
  "invalid-status",
  "stale-version",
  "too-early",
  "handover-not-found",
  "publish-limit",
]);

// An entry id of no entry of the organisation: another organisation's entry is
// found by nobody (`scoped`), so it is this too.
export const entryNotFound = () =>
  fail("register.errors.entry-not-found", { status: 404 });

// The change the entry's status does not allow (a destroyed item is edited,
// a handed-over one published).
export const invalidStatus = (status: string) =>
  fail("register.errors.invalid-status", { status: 409, params: { status } });

export const staleVersion = () =>
  fail("register.errors.stale-version", { status: 409 });

// A destruction before the organisation's own delay has passed.
export const tooEarly = (days: number) =>
  fail("register.errors.too-early", { status: 409, params: { days } });

// A handover that is none of the entry's listing, or none of the organisation's.
export const handoverNotFound = () =>
  fail("register.errors.handover-not-found", { status: 404 });

// An organisation without the badge that already keeps `max` items open.
export const publishLimit = (max: number) =>
  fail("register.errors.publish-limit", { status: 409, params: { max } });

// A write that names the version it read: a lost version is the 409 at once.
export const lockedOn = <T>(write: () => Promise<T>) =>
  lock(true, write, { stale: staleVersion, lost: [ConflictError] });

// A write that does not: retried on a conflict, then the 409.
export const locked = <T>(write: () => Promise<T>) =>
  lock(false, write, { stale: staleVersion });
