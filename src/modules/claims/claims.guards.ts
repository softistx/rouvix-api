import type { Viewer } from "@/auth/access";
import { editsOwned } from "@/auth/guards";
import type { Context } from "@/http/context";
import type { ListingDocument } from "@/modules/listings";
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
