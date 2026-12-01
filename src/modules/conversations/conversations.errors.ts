import { defineCodes } from "@/i18n/define-codes";
import { fail } from "@/shared/errors";

// The codes the module answers with (`conversations.errors.<slug>`): the
// inventory `ErrorCode` (src/i18n/codes.ts) gathers. Their messages are
// translations in the database (src/migrations), CONTEXT.md lists them. A
// refusal about one input field (the text, the photo) is a field of one
// `validation.errors.invalid-input`.
export const codes = defineCodes("conversations", [
  "not-participant",
  "blocked-content",
  "blocked",
]);

// A conversation that does not exist or that the viewer has no part in: one
// answer, so no id can be probed.
export const notParticipant = () =>
  fail("conversations.errors.not-participant", { status: 403 });

// A link or a phone number in the first messages, or from a low-trust
// account: refused, the message is not delivered.
export const blockedContent = () =>
  fail("conversations.errors.blocked-content", { status: 422 });

// One side blocked the conversation: neither side sends any more.
export const conversationBlocked = () =>
  fail("conversations.errors.blocked", { status: 409 });
