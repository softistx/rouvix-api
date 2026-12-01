import { defineMediaKind } from "@softistx/alxia-media";
import { withImageRendition } from "@softistx/alxia-media/image";
import type { SelfieRequirements } from "@/modules/claims";
import type { ConversationMedia } from "./services/conversation-media.service";

// What the chat photo kind reads beside the claims' and the listings' kinds:
// `conversationMedia`, which the derive of src/http/media.ts adds.
export interface ChatMediaRequirements extends SelfieRequirements {
  readonly conversationMedia: ConversationMedia;
}

export const CHAT_PHOTO_KIND = "conversation-photos";
export const CHAT_PHOTO_FULL = "full";
export const MAX_CHAT_PHOTO_BYTES = 8 * 1024 * 1024;
export const MAX_CHAT_PHOTO_SIDE = 1600;

// A photo sent in a conversation (spec §5.10). Written like a listing photo
// (a signed-in, unsuspended account, the same hourly upload budget), sniffed,
// re-encoded as one WebP with no metadata (no EXIF place), the upload itself
// never kept. Read by the two sides of the conversation that carries it, each
// read noted by the service; never public. `no-store`: no cache keeps it.
export const conversationPhotos = defineMediaKind<ChatMediaRequirements>({
  name: CHAT_PHOTO_KIND,
  accept: ["image/jpeg", "image/png", "image/webp"],
  maxBytes: MAX_CHAT_PHOTO_BYTES,
  authorizeWrite: ({ listingMedia }) => listingMedia.mayWrite(),
  authorizeRead: ({ conversationMedia }, key) => conversationMedia.mayRead(key),
  keepOriginal: false,
  cacheControl: "private, no-store",
  ...withImageRendition({
    format: "webp",
    full: { fit: "inside", maxSide: MAX_CHAT_PHOTO_SIDE },
  }),
});

export const conversationKinds = [conversationPhotos];
