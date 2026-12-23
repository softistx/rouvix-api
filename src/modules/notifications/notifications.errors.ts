import { NotifyError } from "@softistx/notify";
import { defineCodes } from "@/i18n/define-codes";
import { fail } from "@/shared/errors";

// The codes the module answers with (`notifications.errors.<slug>`); their
// messages are translations in the database (src/migrations), CONTEXT.md lists
// them. They are @softistx/notify's own refusal codes, worded here.
export const codes = defineCodes("notifications", [
  "push-unavailable",
  "invalid-subscription",
  "invalid-argument",
  "unknown-type",
  "unknown-channel",
  "channel-locked",
]);

const STATUS = {
  "push-unavailable": 503,
  "invalid-subscription": 400,
  "invalid-argument": 400,
  "unknown-type": 400,
  "unknown-channel": 400,
  "channel-locked": 409,
} as const;

// A refusal of the notify service as the API's own error; anything else (a
// store failure, a retryable delivery) stays what it was, an internal error.
export function refusedAs(error: unknown): unknown {
  if (!(error instanceof NotifyError) || !(error.code in STATUS)) return error;
  const slug = error.code as keyof typeof STATUS;
  return fail(`notifications.errors.${slug}`, { status: STATUS[slug] });
}
