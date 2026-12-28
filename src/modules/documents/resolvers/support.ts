import { requireUser, requireWritable } from "@/auth/guards";
import type { Context } from "@/http/context";
import { listingIdOf } from "@/modules/listings";
import { fail } from "@/shared/errors";
import { throttleVisitor } from "@/throttle";

// The guard-then-services call of the receipt: the signed-in account and its
// own listing. Anybody else's, and an unknown id, is the one 404.
export async function authorOf(ctx: Context, listingId: string) {
  const viewer = requireUser(ctx);
  const listing = await ctx.services.listings.findLive(listingIdOf(listingId));
  if (listing === undefined || listing.authorId !== viewer.id) {
    throw fail("listings.errors.listing-not-found", { status: 404 });
  }
  await requireWritable(ctx, listing.orgId);
  return { viewer, listing };
}

// The public poster's call: the address counted first, then the listing a
// visitor may read.
export async function readableListing(ctx: Context, listingId: string) {
  await throttleVisitor(ctx);
  return ctx.services.listings.publicById(listingIdOf(listingId));
}
