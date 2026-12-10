import { definePlugin } from "@softistx/alxia";
import {
  type ClavixPictureHandler,
  clavixPictureRoute,
} from "@softistx/alxia-clavix/picture";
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
import { requireClientMiddleware } from "./csrf";
import { type PictureAuthorize, pictureAuthorizer } from "./picture";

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
    // `GET /media/accounts/:accountId/picture`, built from its authorizer
    // (`picture.ts`), which this plugin feeds with the request's viewer.
    picture: (authorize: PictureAuthorize) => ClavixPictureHandler;
  },
  bucket: MediaBucket,
) =>
  definePlugin<{ viewer: Viewer | null }>()((app) => {
    const pictures = pictureAuthorizer();
    return (
      app
        .use(MEDIA_PREFIX, requireClientMiddleware)
        .derive(({ viewer, request }) => {
          pictures.remember(request, viewer);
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
        // The account's Clavix picture, shared route, the caller's own only.
        .plugin(clavixPictureRoute(deps.picture(pictures.authorize)))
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
