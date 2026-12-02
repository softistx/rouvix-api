import { defineCodes } from "@/i18n/define-codes";
import { fail } from "@/shared/errors";

// The codes the module answers with (`notifications.errors.<slug>`): the
// inventory `ErrorCode` (src/i18n/codes.ts) gathers. Their messages are
// translations in the database (src/migrations), CONTEXT.md lists them. A
// refusal about one input field (a push endpoint) is a field of one
// `validation.errors.invalid-input`.
export const codes = defineCodes("notifications", [
  "notification-not-found",
  "push-unavailable",
]);

// No Web Push is wired (no VAPID keys, or no adapter for production): the
// browser keeps the in-app notices and the e-mail copies.
export const pushUnavailable = () =>
  fail("notifications.errors.push-unavailable", { status: 503 });
