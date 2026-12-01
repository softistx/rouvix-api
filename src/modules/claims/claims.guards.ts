import type { Viewer } from "@/auth/access";
import { editsOwned } from "@/auth/guards";
import type { Context } from "@/http/context";
import type { ListingDocument } from "@/modules/listings";
import { tooMany } from "@/throttle/throttle.errors";
import { ownListing } from "./claims.errors";

// What a claimant's operations call after the sign-in check: nobody claims a
// listing they may edit (their own, or their organisation's register's).
export async function rejectOwnListing(
  ctx: Pick<Context, "access">,
  viewer: Viewer,
  listing: ListingDocument,
) {
  if (await editsOwned(ctx, viewer, listing)) throw ownListing();
}

// What `createClaim` calls first, after the sign-in check: one call against
// the account's daily budget of claims (fails closed). A spent budget is
// `throttle.errors.too-many` (429) with the wait.
export async function throttleClaimWrite(
  ctx: Pick<Context, "throttle">,
  accountId: string,
) {
  const verdict = await ctx.throttle.take("claim-write", accountId);
  if (!verdict.allowed) throw tooMany(verdict.retryAfter);
}
