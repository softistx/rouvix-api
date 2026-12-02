import type { ListingDocument } from "@/modules/listings";
import { publicPhotoKeys } from "@/modules/listings";
import type { ReceiptFacts } from "./models";

// `RVX-<country>-<year>-<n>`, n on six digits at least (`RVX-CM-2026-000123`).
export const SEQUENCE_DIGITS = 6;
const REFERENCE = /^RVX-([A-Z]{2})-(\d{4})-(\d{6,})$/;
// 32 random bytes in base64url: no other shape is a token.
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export const referenceOf = (
  countryCode: string,
  year: number,
  sequence: number,
) =>
  `RVX-${countryCode}-${year}-${String(sequence).padStart(SEQUENCE_DIGITS, "0")}`;

export const isReferenceShaped = (reference: string) =>
  REFERENCE.test(reference);

export const isTokenShaped = (token: string) => TOKEN.test(token);

type FactsSource = Pick<
  ListingDocument,
  | "countryCode"
  | "categoryKey"
  | "documentType"
  | "title"
  | "description"
  | "date"
  | "place"
  | "public"
>;

// What the receipt declares: the author's own words and an ID document's
// masked number and holder hint, never its sealed fields.
export function receiptFacts(listing: FactsSource): ReceiptFacts {
  return {
    countryCode: listing.countryCode,
    categoryKey: listing.categoryKey,
    documentType: listing.documentType,
    title: listing.title,
    description: listing.description,
    date: listing.date.toISOString().slice(0, 10),
    placeLabel: listing.place.label,
    city: listing.place.city,
    maskedNumber: listing.public.maskedNumber,
    holderHint: listing.public.holderHint,
  };
}

// The only thing the public check says of the item: its type.
export const itemTypeOf = (facts: ReceiptFacts) =>
  facts.documentType ?? facts.categoryKey;

// A receipt declares what was published once: a draft or a pending listing
// has no content the public could rely on yet.
export const hasBeenPublished = (listing: { publishedAt: Date | null }) =>
  listing.publishedAt !== null;

// The poster's text, from the public view: an object's title, an ID
// document's type with its masked number and holder hint, and the town unless
// the document hides it. `label` is the translated kind (Lost, Found).
export function posterText(
  listing: Pick<ListingDocument, "documentType" | "title" | "public" | "place">,
  label: string,
) {
  const what =
    listing.documentType === null
      ? [listing.title, listing.place.city]
      : [
          listing.documentType,
          listing.public.maskedNumber,
          listing.public.holderHint,
        ];
  return [label, ...what.filter((part) => !!part)].join(" · ");
}

// The public page of a listing, which the poster's QR code points to.
export const publicUrlOf = (base: string, listingId: string) =>
  `${base.replace(/\/+$/, "")}/listings/${listingId}`;

export const shareLinks = (url: string, text: string) => ({
  whatsappUrl: `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`,
  facebookUrl: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`,
});

// The first photo a visitor may see, in the public view's own words: an
// object's as it is, else the blurred copy; never an ID document's own key.
export function posterPhoto(
  listing: Pick<ListingDocument, "documentType" | "photos">,
) {
  const shown = publicPhotoKeys(listing);
  const key = shown.photoKeys[0];
  if (key !== undefined) return { key, blurred: false };
  const blurred = shown.blurredPhotoKeys[0];
  return blurred === undefined ? null : { key: blurred, blurred: true };
}
