import { defineMediaKind } from "@softistx/alxia-media";
import { withImageRendition } from "@softistx/alxia-media/image";
import type { MediaRequirements } from "@/modules/listings";
import type { OrganisationMedia } from "./services/organisation-media.service";

// What the documents kind reads beside the listing kinds' `listingMedia`:
// `organisationMedia`, which the derive of src/http/media.ts adds.
export interface DocumentRequirements extends MediaRequirements {
  readonly organisationMedia: OrganisationMedia;
}

export const DOCUMENT_KIND = "organisation-documents";
export const DOCUMENT_FULL = "full";
export const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;
export const MAX_DOCUMENT_SIDE = 2400;

// A private document of an organisation, as a photo or a scan: the official
// letter or registration it sends with its verification request (spec §5.12),
// or a paper attached to a register entry (a deposit slip). Written like a
// photo (a signed-in, unsuspended account, the same hourly upload budget),
// sniffed, re-encoded as one WebP of 2400 px at most with no metadata, the
// upload itself never kept. Private: read by the uploader until it is attached,
// then as `OrganisationMedia` says, never public. `no-store`: no cache keeps
// it.
export const organisationDocuments = defineMediaKind<DocumentRequirements>({
  name: DOCUMENT_KIND,
  accept: ["image/jpeg", "image/png", "image/webp"],
  maxBytes: MAX_DOCUMENT_BYTES,
  authorizeWrite: ({ listingMedia }) => listingMedia.mayWrite(),
  authorizeRead: ({ organisationMedia }, key) => organisationMedia.mayRead(key),
  keepOriginal: false,
  cacheControl: "private, no-store",
  ...withImageRendition({
    format: "webp",
    full: { fit: "inside", maxSide: MAX_DOCUMENT_SIDE },
  }),
});

export const organisationKinds = [organisationDocuments];
