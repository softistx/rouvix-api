import { defineCodes } from "@/i18n/define-codes";
import { fail } from "@/shared/errors";

// The codes the module answers with (`handovers.errors.<slug>`): the inventory
// `ErrorCode` (src/i18n/codes.ts) gathers. Their messages are translations in
// the database (src/migrations), CONTEXT.md lists them. A refusal about one
// input field (the place, the time, the stars) is a field of one
// `validation.errors.invalid-input`.
export const codes = defineCodes("handovers", [
  "code-invalid",
  "code-attempts",
  "not-agreed",
  "not-proposed",
  "already-agreed",
  "not-finder",
  "not-claimant",
  "not-confirmed",
  "review-closed",
  "already-reviewed",
  "code-expired",
  "code-not-issued",
  "proposal-changed",
]);

// The code did not match; `remaining` tries are left on this handover.
export const codeInvalid = (remaining: number) =>
  fail("handovers.errors.code-invalid", {
    status: 403,
    params: { remaining },
  });

// Five codes were tried: the handover takes no more.
export const codeAttempts = () =>
  fail("handovers.errors.code-attempts", { status: 403 });

// The code needs a handover both sides agreed and nobody confirmed yet.
export const notAgreed = () =>
  fail("handovers.errors.not-agreed", { status: 409 });

// Accepting needs a proposal still waiting.
export const notProposed = () =>
  fail("handovers.errors.not-proposed", { status: 409 });

// The code is past its validity: the claimant asks for a new one.
export const codeExpired = () =>
  fail("handovers.errors.code-expired", { status: 409 });

// Agreed, but the claimant has not shown a code yet.
export const codeNotIssued = () =>
  fail("handovers.errors.code-not-issued", { status: 409 });

// The waiting proposal is no longer the time and place the one accepting saw.
export const proposalChanged = () =>
  fail("handovers.errors.proposal-changed", { status: 409 });

// The place and time cannot change once the claimant accepted.
export const alreadyAgreed = () =>
  fail("handovers.errors.already-agreed", { status: 409 });

// Proposing and confirming are the finder's.
export const notFinder = () =>
  fail("handovers.errors.not-finder", { status: 403 });

// Accepting, and holding the code, are the claimant's.
export const notClaimant = () =>
  fail("handovers.errors.not-claimant", { status: 403 });

// A review follows a confirmed handover.
export const notConfirmed = () =>
  fail("handovers.errors.not-confirmed", { status: 409 });

// A review is written within 14 days of the handover.
export const reviewClosed = () =>
  fail("handovers.errors.review-closed", { status: 409 });

// One review per side.
export const alreadyReviewed = () =>
  fail("handovers.errors.already-reviewed", { status: 409 });
