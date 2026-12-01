import { requireUser } from "@/auth/guards";
import type { Resolvers } from "@/generated/graphql/resolvers";
import {
  throttleMessageWrite,
  throttleReportWrite,
} from "../conversations.guards";
import { scamNotice } from "../conversations.texts";
import { conversationOf, conversationsOf } from "./support";

// Every operation calls its guard first: the signed-in account, and for a
// conversation, that it is one of its two sides. Nothing returned names the
// other side but a display name and a badge.
export const conversationResolvers: Resolvers = {
  Query: {
    myConversations: (_, __, ctx) => conversationsOf(ctx),
    conversation: async (_, { id }, ctx) =>
      (await conversationOf(ctx, id)).conversation,
  },
  Mutation: {
    sendMessage: async (_, { conversationId, text, photoKey }, ctx) => {
      await throttleMessageWrite(ctx, requireUser(ctx).id);
      const { viewer, conversation } = await conversationOf(
        ctx,
        conversationId,
      );
      return ctx.services.conversations.send(viewer, conversation, {
        text,
        photoKey,
      });
    },
    reportMessage: async (_, { conversationId, messageId }, ctx) => {
      await throttleReportWrite(ctx, requireUser(ctx).id);
      const { viewer, conversation } = await conversationOf(
        ctx,
        conversationId,
      );
      await ctx.services.conversations.report(viewer, conversation, messageId);
      return true;
    },
    blockConversation: async (_, { conversationId }, ctx) => {
      const { viewer, conversation } = await conversationOf(
        ctx,
        conversationId,
      );
      return ctx.services.conversations.block(viewer, conversation);
    },
  },
  Conversation: {
    id: (conversation) => conversation._id.toHexString(),
    listingId: (conversation) => conversation.listingId.toHexString(),
    other: (conversation, _, ctx) =>
      ctx.services.conversations.otherSide(requireUser(ctx), conversation),
    blockedByMe: (conversation, _, ctx) =>
      conversation.blockedBy === requireUser(ctx).id,
    scamNotice: (_, __, ctx) => scamNotice(requireUser(ctx).locale),
    messages: (conversation, args, ctx) => {
      requireUser(ctx);
      return ctx.services.conversations.messages(conversation, args);
    },
  },
  Message: {
    id: (message) => message._id.toHexString(),
    mine: (message, _, ctx) => message.senderId === requireUser(ctx).id,
    scamWarning: (message, _, ctx) =>
      message.flagged && message.senderId !== requireUser(ctx).id,
  },
};
