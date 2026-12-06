import { definePlugin } from "@softistx/alxia";
import { type MediaBucket, mediaRoutes } from "@softistx/alxia-media";
import type { Access, Viewer } from "../auth/access";
import type { AppMongo } from "../config/db";
import { type IdentityDirectory, pictureKeyOf } from "../modules/accounts";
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
    // The caller's picture URL, read live from Clavix.
    identity: Pick<IdentityDirectory, "of">;
    // Reads the Clavix picture of `GET /media/avatar/:key`; a spec gives its own.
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
        // Served under the picture's key (`/media/avatar/<key>`): another key,
        // or none held, is a 404.
        .get(
          `${MEDIA_PREFIX}/avatar/:key`,
          async ({ viewer, params, reply }) => {
            const url = viewer
              ? (await deps.identity.of(viewer.id)).pictureUrl
              : null;
            const avatar =
              pictureKeyOf(url) === params.key.toLowerCase()
                ? await readAvatar(url, deps.readPicture)
                : null;
            return avatar === null
              ? reply(404, undefined, {
                  headers: { "cache-control": "no-store" },
                })
              : reply(200, avatar.bytes, { headers: avatarHeaders(avatar) });
          },
        )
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
