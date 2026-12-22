import DataLoader from "dataloader";
import type { ObjectId } from "mongodb";
import type { ListingDocument, ListingsService } from "@/modules/listings";

// The listings a claimant's claims are on, one query for a page of them; null
// for one a visitor may no longer read. Built per request, with the services.
export function claimedListingLoader(
  listings: Pick<ListingsService, "publicByIds">,
) {
  return new DataLoader(
    async (ids: readonly ObjectId[]): Promise<(ListingDocument | null)[]> => {
      const found = await listings.publicByIds(ids);
      const byId = new Map(found.map((l) => [l._id.toHexString(), l]));
      return ids.map((id) => byId.get(id.toHexString()) ?? null);
    },
    { cacheKeyFn: (id) => id.toHexString() },
  );
}
