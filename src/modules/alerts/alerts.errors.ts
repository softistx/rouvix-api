import { defineCodes } from "@/i18n/define-codes";
import { fail, retryParams } from "@/shared/errors";

// The codes the module answers with (`alerts.errors.<slug>`): the inventory
// `ErrorCode` (src/i18n/codes.ts) gathers. Their messages are translations in
// the database (src/migrations), CONTEXT.md lists them. A refusal about one
// input field (a holder name, the last characters) is a field of one
// `validation.errors.invalid-input`.
export const codes = defineCodes("alerts", [
  "limit",
  "alert-not-found",
  "too-many-alerts",
]);

// The account already holds the most alerts it may.
export const alertLimit = (limit: number) =>
  fail("alerts.errors.limit", { status: 409, params: { limit } });

// An alert that does not exist or is another account's: one answer.
export const alertNotFound = () =>
  fail("alerts.errors.alert-not-found", { status: 404 });

// The account saved too many alerts today: 429, with the wait in seconds and
// minutes (a document alert is a guess, and guesses are slow by design).
export const tooManyAlerts = (retryAfter: number) =>
  fail("alerts.errors.too-many-alerts", {
    status: 429,
    params: retryParams(retryAfter),
  });
