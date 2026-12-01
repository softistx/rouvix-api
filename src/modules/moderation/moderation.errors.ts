import { defineCodes } from "@/i18n/define-codes";
import { fail } from "@/shared/errors";

// The codes the module answers with (`moderation.errors.<slug>`): the
// inventory `ErrorCode` (src/i18n/codes.ts) gathers. Their messages are
// translations in the database (src/migrations), CONTEXT.md lists them. A
// refusal about one input field (a reason, a target) is a field of one
// `validation.errors.invalid-input`.
export const codes = defineCodes("moderation", [
  "target-not-found",
  "own-target",
  "report-not-found",
  "report-not-open",
  "account-not-found",
  "already-suspended",
  "not-suspended",
  "staff-account",
  "own-report",
  "own-account",
]);

// What a report names does not exist, or is not public: one answer, so a
// report never tells the reporter what exists.
export const targetNotFound = () =>
  fail("moderation.errors.target-not-found", { status: 404 });

// Nobody reports themselves, their own listing or their own organisation.
export const ownTarget = () =>
  fail("moderation.errors.own-target", { status: 403 });

// A report id that names no report.
export const reportNotFound = () =>
  fail("moderation.errors.report-not-found", { status: 404 });

// The decision needs a report still open; `status` is where it stands.
export const reportNotOpen = (status: string) =>
  fail("moderation.errors.report-not-open", {
    status: 409,
    params: { status },
  });

// An account id that names no account.
export const accountNotFound = () =>
  fail("moderation.errors.account-not-found", { status: 404 });

// The account is already suspended: the second of two suspensions at once.
export const alreadySuspended = () =>
  fail("moderation.errors.already-suspended", { status: 409 });

// The account is not suspended: nothing to restore.
export const notSuspended = () =>
  fail("moderation.errors.not-suspended", { status: 409 });

// A moderator is not suspended by a moderator: the platform admin removes the
// role first.
export const staffAccount = () =>
  fail("moderation.errors.staff-account", { status: 403 });

// A report about the moderator, or about what the moderator's organisation
// owns, is decided by another moderator.
export const ownReport = () =>
  fail("moderation.errors.own-report", { status: 403 });

// A moderator does not suspend their own account.
export const ownAccount = () =>
  fail("moderation.errors.own-account", { status: 403 });
