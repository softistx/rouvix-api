import { defineCodes } from "@/i18n/define-codes";
import { fail } from "@/shared/errors";

// The codes the module answers with (`documents.errors.<slug>`): the inventory
// `ErrorCode` (src/i18n/codes.ts) gathers. Their messages are translations in
// the database (src/migrations), CONTEXT.md lists them. A listing that does
// not exist or is not the viewer's is `listings.errors.listing-not-found`.
export const codes = defineCodes("documents", ["not-lost", "not-published"]);

// A loss receipt is for a lost item's listing.
export const notLost = () => fail("documents.errors.not-lost", { status: 409 });

// A receipt declares what was published: a draft has none yet.
export const notPublished = () =>
  fail("documents.errors.not-published", { status: 409 });
