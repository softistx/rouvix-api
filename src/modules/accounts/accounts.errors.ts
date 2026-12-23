import { defineCodes } from "@/i18n/define-codes";
import { fail } from "@/shared/errors";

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
  "phone-required",
  "email-not-verified",
  "email-missing",
  "credentials-invalid",
  "password-too-short",
  "link-invalid",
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

// Declaring and claiming need a phone number to reach the account's holder
// (owner, 2026-12-01): the profile's `phone`, set through `updateProfile`.
export const phoneRequired = () =>
  fail("accounts.errors.phone-required", { status: 403, field: "phone" });

// Declaring and claiming need an e-mail address the holder proved (the link
// mailed at sign-up): a signed-in account with an unproved one may do the rest.
export const emailNotVerified = () =>
  fail("accounts.errors.email-not-verified", { status: 403 });
