import {
  editsOwned,
  requireListingEditor,
  requireUser,
  requireWritable,
} from "@/auth/guards";
import type { Context } from "@/http/context";
import { listingIdOf } from "@/modules/listings";
import { claimNotFound } from "../claims.errors";
import { rejectOwnListing } from "../claims.guards";

// The guard-then-services call of a claimant's operations: the signed-in
// account (`requireUser`, or `requireDeclarant` for the operation that writes
// the claim: a phone and a proved e-mail), and the public listing it claims,
// which is not its own.
export async function claimantOf(
  ctx: Context,
  listingId: string,
  guard: typeof requireUser = requireUser,
) {
  const viewer = guard(ctx);
  const listing = await ctx.services.listings.publicById(
    listingIdOf(listingId),
  );
  await rejectOwnListing(ctx, viewer, listing);
  // No new claim on a suspended organisation's listing.
  await requireWritable(ctx, listing.orgId);
  return { viewer, listing };
}

// The listing's editor reading its claims (404 for any other account).
export async function reviewerOf(ctx: Context, listingId: string) {
  return requireListingEditor(ctx, () =>
    ctx.services.listings.findLive(listingIdOf(listingId)),
  );
}

// The finder deciding a claim: the claim, when the viewer may edit its
// listing. Any other claim is not found.
export async function deciderOf(ctx: Context, id: string) {
  const viewer = requireUser(ctx);
  const claim = await ctx.services.claims.find(id);
  const listing =
    claim &&
    (await ctx.services.listings.findLive(claim.listingId.toHexString()));
  if (!claim || !listing || !(await editsOwned(ctx, viewer, listing))) {
    throw claimNotFound();
  }
  await requireWritable(ctx, listing.orgId);
  return { viewer, claim };
}
