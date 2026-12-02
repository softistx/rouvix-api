import {
  JanusError,
  MailThrottledError,
  StoreFailure,
  TokenError,
  UserInactiveError,
  UserInvalidError,
} from "@softistx/janus";
import { defineCodes } from "@/i18n/define-codes";
import { fail } from "@/shared/errors";
import { tooMany } from "@/throttle/throttle.errors";

// The codes the module answers with (`accounts.errors.<slug>`): the inventory
// `ErrorCode` (src/i18n/codes.ts) gathers. Their messages are translations in
// the database (src/migrations), CONTEXT.md lists them.
export const codes = defineCodes("accounts", [
  "suspended",
  "unknown-country",
  "invalid-phone",
  "channel-unavailable",
  "code-invalid",
  "code-expired",
]);

// The account is suspended: it passes no guard (src/auth/guards.ts), and a
// sign-in that reaches a suspended account ends here.
export const suspended = () =>
  fail("accounts.errors.suspended", { status: 403 });

// A number whose country the dial-code table does not know: a sign-in, or a
// script that was not told it with `--country`.
export const unknownCountry = (phone?: string) =>
  fail("accounts.errors.unknown-country", {
    status: 400,
    field: "phone",
    ...(phone === undefined ? {} : { params: { prefix: phone.slice(0, 4) } }),
  });

// What was typed is no phone number in international form.
export const invalidPhone = () =>
  fail("accounts.errors.invalid-phone", { status: 400, field: "phone" });

// A sign-in channel no code can be sent through yet (the e-mail one waits for
// janus: a phone-first account has no e-mail field its e-mail flows can use).
export const channelUnavailable = () =>
  fail("accounts.errors.channel-unavailable", {
    status: 400,
    field: "channel",
  });

// The code does not match; `attemptsLeft` more tries, 0 once the code is spent.
export const codeInvalid = (attemptsLeft: number) =>
  fail("accounts.errors.code-invalid", {
    status: 401,
    field: "code",
    params: { attemptsLeft },
  });

// No code to check: unknown, spent, expired or sent to another number. One
// answer for all, which tells nothing about the number: ask for a new code.
export const codeExpired = () =>
  fail("accounts.errors.code-expired", { status: 400, field: "code" });

// What janus refuses a code request or its confirmation with, as the API's
// refusal; anything else is rethrown (a `StoreFailure` is the 503 of the
// transport). A refusal of a wrong code and of a gone one are the two a
// visitor can act on; every other one of janus's means "ask a new code".
export function fromJanus(error: unknown): unknown {
  if (error instanceof MailThrottledError)
    return tooMany(error.retryAfter ?? 60);
  if (error instanceof UserInvalidError) return invalidPhone();
  if (error instanceof UserInactiveError) return suspended();
  if (error instanceof StoreFailure || !(error instanceof JanusError)) {
    return error;
  }
  if (error instanceof TokenError && error.code === "CODE_INVALID") {
    return codeInvalid(error.attemptsLeft ?? 0);
  }
  return codeExpired();
}
