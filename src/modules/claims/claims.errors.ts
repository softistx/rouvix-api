import { defineCodes } from "@/i18n/define-codes";
import { fail, retryParams } from "@/shared/errors";

// The codes the module answers with (`claims.errors.<slug>`): the inventory
// `ErrorCode` (src/i18n/codes.ts) gathers. Their messages are translations in
// the database (src/migrations), CONTEXT.md lists them. A refusal about one
// input field (an answer, the last characters, the selfie) is a field of one
// `validation.errors.invalid-input`.
export const codes = defineCodes("claims", [
  "own-listing",
  "limit",
  "daily-limit",
  "locked",
  "proof-failed",
  "not-open",
  "already-claimed",
  "claim-not-found",
  "not-pending",
]);

// Nobody claims what they or their organisation declared.
export const ownListing = () =>
  fail("claims.errors.own-listing", { status: 403 });

// The account already has the most open claims it may.
export const claimLimit = (limit: number) =>
  fail("claims.errors.limit", { status: 409, params: { limit } });

// The account made too many claims in the last day: 429 with the wait.
export const dailyLimit = (limit: number, retryAfter: number) =>
  fail("claims.errors.daily-limit", {
    status: 429,
    params: { limit, ...retryParams(retryAfter) },
  });

// Three failed proofs on one listing lock the account out of it.
export const claimLocked = () => fail("claims.errors.locked", { status: 403 });

// The digits did not match; `remaining` tries are left on this listing.
export const proofFailed = (remaining: number) =>
  fail("claims.errors.proof-failed", { status: 403, params: { remaining } });

// The listing takes no claim: not a found item, or not open.
export const claimNotOpen = () =>
  fail("claims.errors.not-open", { status: 409 });

// The account already has a claim waiting or accepted on the listing.
export const alreadyClaimed = () =>
  fail("claims.errors.already-claimed", { status: 409 });

// A claim that does not exist or that the viewer has no part in: one answer.
export const claimNotFound = () =>
  fail("claims.errors.claim-not-found", { status: 404 });

// The decision (accept, reject, withdraw) needs a claim still waiting.
export const claimNotPending = (status: string) =>
  fail("claims.errors.not-pending", { status: 409, params: { status } });
