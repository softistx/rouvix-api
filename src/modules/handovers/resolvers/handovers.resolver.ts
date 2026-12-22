import { requireUser } from "@/auth/guards";
import type { Resolvers } from "@/generated/graphql/resolvers";
import { conversationOf } from "@/modules/conversations/resolvers/support";
import { throttleCodeReissue, throttleProposal } from "../handovers.guards";
import { handoverOf, listingOfConversation } from "./support";

// Every operation calls its guard first (`conversationOf`: a signed-in side of
// the conversation); who may propose, accept, confirm or review is then the
// service's, against the handover's two sides.
export const handoverResolvers: Resolvers = {
  Query: {
    suggestSafePlaces: async (_, { conversationId }, ctx) => {
      const { listing } = await listingOfConversation(ctx, conversationId);
      return ctx.services.handovers.suggestSafePlaces(listing);
    },
  },
  Mutation: {
    proposeHandover: async (_, { conversationId, safePlaceId, at }, ctx) => {
      const { viewer, conversation } = await conversationOf(
        ctx,
        conversationId,
      );
      await throttleProposal(ctx, viewer.id);
      return ctx.services.handovers.propose(viewer, conversation, {
        safePlaceId,
        at,
      });
    },
    counterHandover: async (_, { conversationId, safePlaceId, at }, ctx) => {
      const { viewer, conversation, handover } = await handoverOf(
        ctx,
        conversationId,
      );
      await throttleProposal(ctx, viewer.id);
      return ctx.services.handovers.counter(viewer, conversation, handover, {
        safePlaceId,
        at,
      });
    },
    acceptCounterHandover: async (
      _,
      { conversationId, safePlaceId, at },
      ctx,
    ) => {
      const { viewer, handover } = await handoverOf(ctx, conversationId);
      return ctx.services.handovers.acceptCounter(viewer, handover, {
        safePlaceId,
        at,
      });
    },
    acceptHandover: async (_, { conversationId, safePlaceId, at }, ctx) => {
      const { viewer, handover } = await handoverOf(ctx, conversationId);
      return ctx.services.handovers.accept(viewer, handover, {
        safePlaceId,
        at,
      });
    },
    reissueHandoverCode: async (_, { conversationId }, ctx) => {
      const { viewer, handover } = await handoverOf(ctx, conversationId);
      await throttleCodeReissue(ctx, viewer.id);
      return ctx.services.handovers.reissueCode(viewer, handover);
    },
    confirmHandover: async (_, { conversationId, code }, ctx) => {
      const { viewer, handover } = await handoverOf(ctx, conversationId);
      return ctx.services.handovers.confirm(viewer, handover, code);
    },
    reviewHandover: async (_, { conversationId, stars, thanks }, ctx) => {
      const { viewer, handover } = await handoverOf(ctx, conversationId);
      return ctx.services.reviews.create(viewer, handover, { stars, thanks });
    },
  },
  Conversation: {
    handover: async (conversation, _, ctx) => {
      requireUser(ctx);
      return (
        (await ctx.services.handovers.ofConversation(conversation)) ?? null
      );
    },
  },
  Handover: {
    id: (handover) => handover._id.toHexString(),
    safePlaceId: (handover) => handover.safePlaceId.toHexString(),
    placeLocation: (handover, _, ctx) => {
      requireUser(ctx);
      return ctx.services.handovers.placeLocation(handover);
    },
    // Absent on a document written before counters: the finder's.
    proposedBy: (handover) => handover.proposedBy ?? "FINDER",
    codeExpiresAt: (handover) => handover.codeExpiresAt ?? null,
    reviews: (handover, _, ctx) => {
      requireUser(ctx);
      return ctx.services.reviews.ofHandover(handover);
    },
  },
  Review: {
    id: (review) => review._id.toHexString(),
    mine: (review, _, ctx) => review.fromId === requireUser(ctx).id,
  },
};
