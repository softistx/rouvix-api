import type { ListingDocument } from "@/modules/listings";
import {
  posterPhoto,
  posterText,
  publicUrlOf,
  shareLinks,
} from "../documents.rules";
import { kindLabel } from "../documents.utils";

// What the shareable poster is made of (spec §5.14), from a listing a visitor
// may read: the masked view's own words and photos, the public URL the QR code
// points to and the two share links built from it.
export class PostersService {
  // `uiUrl`: the base URL of the UI, passed explicitly.
  constructor(private readonly uiUrl: string) {}

  of(listing: ListingDocument) {
    const url = publicUrlOf(this.uiUrl, listing._id.toHexString());
    const text = posterText(listing, kindLabel(listing.kind));
    const photo = posterPhoto(listing);
    return {
      listing,
      text,
      photoKey: photo?.key ?? null,
      photoBlurred: photo?.blurred ?? false,
      url,
      ...shareLinks(url, text),
    };
  }
}
