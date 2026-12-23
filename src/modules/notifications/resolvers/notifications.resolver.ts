import { requireUser } from "@/auth/guards";
import type { Resolvers } from "@/generated/graphql/resolvers";
import { choicesOf, preferenceRows } from "../notifications.utils";

const PAGE_MAX = 50;

// Every operation is the signed-in account's own and calls `requireUser` first:
// the recipient is read from the session, never from an argument.
export const notificationResolvers: Resolvers = {
  Query: {
    notices: async (_, { first, after, unread }, ctx) => {
      const { id } = requireUser(ctx);
      const page = await ctx.services.notifications.list(id, {
        first: Math.min(first, PAGE_MAX),
        ...(after && { after }),
        ...(unread && { unread: true }),
      });
      return {
        edges: page.items.map((node) => ({ cursor: node.id, node })),
        pageInfo: page.pageInfo,
        unreadCount: page.unreadCount,
        seenUpTo: page.seenUpTo,
      };
    },
    notificationPreferences: async (_, __, ctx) => {
      const { id } = requireUser(ctx);
      const view = await ctx.services.notifications.preferences(id);
      return { ...view, preferences: preferenceRows(view.value) };
    },
  },
  Mutation: {
    markNoticesRead: (_, { ids }, ctx) =>
      ctx.services.notifications.markRead(requireUser(ctx).id, ids ?? "all"),
    markNoticesSeen: async (_, { upTo }, ctx) => {
      await ctx.services.notifications.markSeen(requireUser(ctx).id, upTo);
      return true;
    },
    subscribePush: (_, { subscription }, ctx) =>
      ctx.services.notifications.subscribePush(requireUser(ctx).id, {
        endpoint: subscription.endpoint,
        expirationTime: subscription.expirationTime ?? null,
        keys: subscription.keys,
        ...(subscription.userAgent && { userAgent: subscription.userAgent }),
      }),
    unsubscribePush: (_, { endpoint }, ctx) =>
      ctx.services.notifications.unsubscribePush(requireUser(ctx).id, endpoint),
    updateNotificationPreferences: async (
      _,
      { preferences, showPreviews },
      ctx,
    ) => {
      const { id } = requireUser(ctx);
      const view = await ctx.services.notifications.updatePreferences(id, {
        value: choicesOf(preferences ?? []),
        ...(typeof showPreviews === "boolean" && { showPreviews }),
      });
      return { ...view, preferences: preferenceRows(view.value) };
    },
  },
};
