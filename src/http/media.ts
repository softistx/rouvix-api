import { definePlugin } from "@softistx/alxia";
import { type MediaBucket, mediaRoutes } from "@softistx/alxia-media";
import type { Access, Viewer } from "../auth/access";
import type { AppMongo } from "../config/db";
import { ClaimMedia, claimKinds } from "../modules/claims";
import {
  type ChatMediaRequirements,
  ConversationMedia,
  conversationKinds,
} from "../modules/conversations";
import { ListingMedia, listingKinds } from "../modules/listings";
import type { AuditWriter } from "../modules/moderation";
import {
  type DocumentRequirements,
  OrganisationMedia,
  organisationKinds,
} from "../modules/organisations";
import type { Now } from "../shared/dates";
import { avatarHeaders, readAvatar } from "./avatar";
import { requireClientMiddleware } from "./csrf";

export const MEDIA_PREFIX = "/media";

// The `/media` routes: the only transport beside `/graphql` (a photo is a
// file, never GraphQL bytes, and the bucket is private: no presigned URL). They
// need the client header like `/graphql`, and read the viewer the base's
// middleware resolved, so mount them after it. A kind's callbacks read
// `listingMedia`, derived per request.
export const mediaApp = (
  deps: {
    mongo: AppMongo;
    access: Access;
    now: Now;
    audit: AuditWriter;
    // Reads the Clavix picture of `GET /media/avatar`; a spec gives its own.
    readPicture?: typeof fetch;
  },
  bucket: MediaBucket,
) =>
  definePlugin<{ viewer: Viewer | null }>()((app) => {
    return (
      app
        .use(MEDIA_PREFIX, requireClientMiddleware)
        .derive(({ viewer }) => {
          const options = {
            viewer,
            access: deps.access,
            mongo: deps.mongo,
            now: deps.now,
            audit: deps.audit,
          };
          return {
            listingMedia: new ListingMedia(options),
            claimMedia: new ClaimMedia(options),
            conversationMedia: new ConversationMedia(options),
            organisationMedia: new OrganisationMedia(options),
          };
        })
        // The caller's own profile photo, from Clavix, streamed (never a URL).
        .get(`${MEDIA_PREFIX}/avatar`, async ({ viewer, reply }) => {
          const avatar = viewer
            ? await readAvatar(viewer, deps.readPicture)
            : null;
          return avatar === null
            ? reply(404, undefined, {
                headers: { "cache-control": "no-store" },
              })
            : reply(200, avatar.bytes, { headers: avatarHeaders(avatar) });
        })
        .plugin(
          mediaRoutes<ChatMediaRequirements & DocumentRequirements>(
            [
              ...listingKinds,
              ...claimKinds,
              ...conversationKinds,
              ...organisationKinds,
            ],
            {
              bucket,
              prefix: MEDIA_PREFIX,
              uploaded: async (uploaded, { listingMedia }) => {
                await listingMedia.recordUpload(uploaded);
                return { key: uploaded.key };
              },
            },
          ),
        )
    );
  });
