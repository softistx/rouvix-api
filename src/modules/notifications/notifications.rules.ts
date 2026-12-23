import type { NotificationKind } from "./notifications.catalogue";

// The part of a listing a preview may be made of.
export interface PreviewSource {
  title: string;
  status: string;
  authorId: string;
  documentType: string | null;
  photos: readonly { blurredKey: string | null }[];
}

const PREVIEW_LENGTH = 60;
const PUBLIC = ["OPEN", "CLAIMED"];

// The item detail a push or a mail may carry when the account turned previews
// on: an object's own title, and nothing else. Never an ID document's (its
// title is the author's free text), never an object the local OCR found ID-like
// (it has a blurred copy), never a title holding a run of six digits or more
// (a number written in it, spaces and dashes or not), never a listing the
// account may not see. Null: no preview, the generic words.
export function previewOf(
  listing: PreviewSource,
  accountId: string,
): string | null {
  if (listing.documentType !== null) return null;
  if (listing.photos.some((photo) => photo.blurredKey !== null)) return null;
  if (!PUBLIC.includes(listing.status) && listing.authorId !== accountId) {
    return null;
  }
  const title = listing.title.replace(/\s+/g, " ").trim();
  const digits = title.replace(/(?<=\d)[\s.\-/()](?=\d)/g, "");
  if (/\d{6,}/.test(digits)) return null;
  return title.length > PREVIEW_LENGTH
    ? `${title.slice(0, PREVIEW_LENGTH - 1)}…`
    : title;
}

// Where a click on a notice, a push or a link in a mail lands: the listing's page when
// there is a preview (the account chose to see detail), else the page of the
// event's kind, which names no item. An alert's notice always opens the public
// listing that satisfied it (`listingId`): the page is the listing's own, and a
// path names no detail of it.
export function pathOf(
  kind: NotificationKind,
  preview: { listingId: string } | null,
  listingId: string | null = null,
): string {
  if (kind === "ALERT" && listingId !== null) {
    return `/items/${encodeURIComponent(listingId)}`;
  }
  if (preview !== null)
    return `/items/${encodeURIComponent(preview.listingId)}`;
  return kind === "MESSAGE" ? "/messages" : "/me";
}
