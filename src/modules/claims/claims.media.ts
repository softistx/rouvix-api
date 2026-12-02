import { defineMediaKind } from "@softistx/alxia-media";
import { withImageRendition } from "@softistx/alxia-media/image";
import type { MediaRequirements } from "@/modules/listings";
import type { ClaimMedia } from "./services/claim-media.service";

// What the selfie kind reads beside the listing kinds' `listingMedia`:
// `claimMedia`, which the derive of src/http/media.ts adds to the context.
export interface SelfieRequirements extends MediaRequirements {
  readonly claimMedia: ClaimMedia;
}

export const SELFIE_KIND = "claim-selfies";
export const SELFIE_FULL = "full";
export const MAX_SELFIE_BYTES = 8 * 1024 * 1024;
export const MAX_SELFIE_SIDE = 1024;

// The selfie a claimant sends with the claim of an ID document (spec §5.9).
// Written like a photo (a signed-in, unsuspended account, the same hourly
// upload budget), sniffed, re-encoded as one WebP of 1024 px at most with no
// metadata, the upload itself never kept. Read by the listing's editors alone,
// once the digits matched, each read noted (ClaimMedia): never by its own
// claimant, never public. `no-store`: no cache keeps it.
export const claimSelfies = defineMediaKind<SelfieRequirements>({
  name: SELFIE_KIND,
  accept: ["image/jpeg", "image/png", "image/webp"],
  maxBytes: MAX_SELFIE_BYTES,
  authorizeWrite: ({ listingMedia }) => listingMedia.mayWrite(),
  authorizeRead: ({ claimMedia }, key) => claimMedia.mayRead(key),
  keepOriginal: false,
  cacheControl: "private, no-store",
  ...withImageRendition({
    format: "webp",
    full: { fit: "inside", maxSide: MAX_SELFIE_SIDE },
  }),
});

export const claimKinds = [claimSelfies];
