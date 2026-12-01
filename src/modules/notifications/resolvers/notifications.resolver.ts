import { requireUser } from "@/auth/guards";
import { identityOf } from "@/auth/identity";
import type { Resolvers } from "@/generated/graphql/resolvers";

// Every operation is the signed-in account's own and calls `requireUser` first:
// nothing here reads another account's notice, setting or subscription.
export const notificationResolvers: Resolvers = {
  Query: {
    notices: (_, { first, after }, ctx) =>
      ctx.services.notices.list(requireUser(ctx).id, { first, after }),
    notificationPreferences: (_, __, ctx) =>
      ctx.services.settings.viewOf(requireUser(ctx)),
  },
  Mutation: {
    markNoticesRead: (_, { ids }, ctx) =>
      ctx.services.notices.markRead(requireUser(ctx).id, ids),
    updateNotificationPreferences: (_, { input }, ctx) =>
      ctx.services.settings.update(requireUser(ctx), {
        ...input,
        locale:
          input.locale === "EN" ? "en" : input.locale === "FR" ? "fr" : null,
      }),
    subscribePush: (_, { input }, ctx) =>
      ctx.services.subscriptions.subscribe(
        identityOf(requireUser(ctx).id),
        input,
      ),
    unsubscribePush: (_, { endpoint }, ctx) =>
      ctx.services.subscriptions.unsubscribe(
        identityOf(requireUser(ctx).id),
        endpoint,
      ),
  },
  Notice: {
    id: (notice) => notice._id.toHexString(),
    listingId: (notice) => notice.listingId?.toHexString() ?? null,
  },
  NotificationPreferences: {
    locale: (settings) => (settings.locale === "en" ? "EN" : "FR"),
  },
};
