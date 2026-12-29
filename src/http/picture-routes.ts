import { definePlugin } from "@softistx/alxia";
import {
  type ClavixPictureHandler,
  clavixPictureRoute,
} from "@softistx/alxia-clavix/picture";
import { isObjectIdString } from "@softistx/mongo";
import type { Access, Viewer } from "../auth/access";
import { isSuspended } from "../auth/guards";
import type { AppMongo } from "../config/db";
import { otherAccountOf } from "../modules/conversations";
import { operatorAccountOf, type PlatformOperators } from "../modules/platform";
import type { OrganisationDirectory } from "../tenancy";
import { mayViewPicture, type PictureContext } from "./picture";

export interface PictureRoutesDeps {
  handler: ClavixPictureHandler<PictureContext>;
  access: Pick<Access, "isModerator" | "isOrgAgent">;
  mongo: AppMongo;
  organisations: Pick<OrganisationDirectory, "byId">;
  platform: Pick<PlatformOperators, "operators">;
  issuer: string;
}

// Asked for when a route names nobody the caller may see: it takes the
// handler's own refusal, so every 404 of these routes is the same.
const NOBODY = "-";

type RouteContext = Omit<PictureContext, "mayView"> & { request: Request };

// The Clavix photos of the people a viewer is shown: an account's own address
// (itself, or a moderator), and, so that no account id is told, a
// conversation's other side and an operator of the platform. A handler cannot
// return a raw `Response` (the picture streams), so each route answers from a
// middleware, as the shared account route does.
export const pictureRoutes = (deps: PictureRoutesDeps) =>
  definePlugin<{ viewer: Viewer | null }>()((app) => {
    const serve = (context: RouteContext, accountId: string | null) =>
      deps.handler(context.request, accountId ?? NOBODY, {
        ...context,
        mayView: () => accountId !== null,
      });
    return app
      .plugin(
        clavixPictureRoute((request, accountId, context) => {
          const { viewer } = context as unknown as { viewer: Viewer | null };
          return deps.handler(request, accountId, {
            ...context,
            mayView: (id) => mayViewPicture(deps.access, viewer, id),
          });
        }),
      )
      .get(
        "/media/conversations/:conversationId/picture",
        async (context) =>
          serve(
            context,
            await conversationAccount(
              deps,
              context.viewer,
              context.params.conversationId,
            ),
          ),
        ({ reply }) => reply(404, { error: "not_found" }),
      )
      .get(
        "/media/operators/:operatorId/picture",
        async (context) =>
          serve(
            context,
            await operatorAccount(
              deps,
              context.viewer,
              context.params.operatorId,
            ),
          ),
        ({ reply }) => reply(404, { error: "not_found" }),
      );
  });

async function conversationAccount(
  deps: PictureRoutesDeps,
  viewer: Viewer | null,
  id: string,
) {
  if (viewer === null || isSuspended(viewer) || !isObjectIdString(id)) {
    return null;
  }
  const conversation = await deps.mongo.db.conversations.findById(id);
  if (conversation === undefined) return null;
  return otherAccountOf(
    {
      access: deps.access,
      organisationOf: (orgId) => deps.organisations.byId(orgId),
    },
    viewer,
    conversation,
  );
}

async function operatorAccount(
  deps: PictureRoutesDeps,
  viewer: Viewer | null,
  operatorId: string,
) {
  if (viewer === null || isSuspended(viewer)) return null;
  return operatorAccountOf(
    { operators: deps.platform.operators, issuer: deps.issuer },
    viewer,
    operatorId,
  );
}
