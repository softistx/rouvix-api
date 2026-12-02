import { defineCodes } from "@/i18n/define-codes";
import { fail } from "@/shared/errors";

// The codes the module answers with (`matching.errors.<slug>`): the inventory
// `ErrorCode` (src/i18n/codes.ts) gathers. Their messages are translations in
// the database (src/migrations), CONTEXT.md lists them. A settings input
// refused as a whole is a field of one `validation.errors.invalid-input`.
export const codes = defineCodes("matching", ["match-not-found"]);

// A match that does not exist or that concerns none of the viewer's listings:
// one answer, so nothing tells a stranger a match exists.
export const matchNotFound = () =>
  fail("matching.errors.match-not-found", { status: 404 });
