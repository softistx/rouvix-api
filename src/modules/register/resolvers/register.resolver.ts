import type { Resolvers } from "@/generated/graphql/resolvers";
import { anonymousName } from "@/modules/conversations";
import { dateString } from "@/modules/listings";
import { audited } from "@/modules/moderation";
import { agent } from "./support";

// The register is private: no operation here is public, and an event's `by` is
// an account the organisation's own agents may see.
export const registerResolvers: Resolvers = {
  RegisterEntry: {
    id: (entry) => entry._id.toHexString(),
    listingId: (entry) => entry.listingId?.toHexString() ?? null,
    foundAt: (entry) => dateString(entry.foundAt),
    // Reached only through the register's operations, each guarded. The fields
    // are listed one by one: nothing of the code leaves with them.
    handover: async (entry, _, ctx) => {
      const pending = await ctx.services.register.pendingHandover(entry);
      if (!pending) return null;
      const { handover, claimant } = pending;
      return {
        id: handover._id.toHexString(),
        status: handover.status,
        claimantName:
          claimant.name ?? anonymousName(ctx.viewer?.locale ?? "fr"),
        claimantPictureVersion: claimant.pictureVersion,
        conversationId: handover.conversationId.toHexString(),
        placeName: handover.placeName,
        placeCity: handover.placeCity,
        at: handover.at,
        codeExpiresAt: handover.codeExpiresAt ?? null,
      };
    },
  },
  Query: {
    registerEntries: async (_, { slug, first, after, ...asked }, ctx) => {
      const { organisation, register } = await agent(ctx, slug);
      return register.list(organisation, { first, after }, asked);
    },
    organisationQueues: async (_, { slug }, ctx) => {
      const { organisation, register } = await agent(ctx, slug);
      return register.queues(organisation);
    },
    registerEntry: async (_, { slug, id }, ctx) => {
      const { organisation, register } = await agent(ctx, slug);
      return register.get(organisation._id, id);
    },
  },
  Mutation: {
    receiveRegisterItem: async (_, { slug, input }, ctx) => {
      const { viewer, organisation, register } = await agent(ctx, slug);
      return audited(
        ctx.services.audit,
        {
          actorId: viewer.id,
          action: "register.intake",
          targetType: "register-entry",
          detail: slug,
        },
        (entry) => entry._id.toHexString(),
        () => register.intake(viewer, organisation._id, input),
      );
    },
    updateRegisterEntry: async (_, { slug, id, input, version }, ctx) => {
      const { viewer, organisation, register } = await agent(ctx, slug);
      return audited(
        ctx.services.audit,
        {
          actorId: viewer.id,
          action: "register.edit",
          targetType: "register-entry",
          detail: slug,
        },
        () => id,
        () => register.edit(viewer, organisation._id, id, input, version),
      );
    },
    publishRegisterEntry: async (_, { slug, id, input }, ctx) => {
      const { viewer, organisation, register } = await agent(ctx, slug);
      return audited(
        ctx.services.audit,
        {
          actorId: viewer.id,
          action: "register.publish",
          targetType: "register-entry",
          detail: slug,
        },
        () => id,
        () => register.publish(viewer, organisation, id, input),
      );
    },
    handOverRegisterEntry: async (_, { slug, id, handoverId, code }, ctx) => {
      const { viewer, organisation, register } = await agent(ctx, slug);
      return audited(
        ctx.services.audit,
        {
          actorId: viewer.id,
          action: "register.hand-over",
          targetType: "register-entry",
          detail: slug,
        },
        () => id,
        () => register.handOver(viewer, organisation._id, id, handoverId, code),
      );
    },
    transferRegisterEntry: async (_, { slug, id, to }, ctx) => {
      const { viewer, organisation, register } = await agent(ctx, slug);
      return audited(
        ctx.services.audit,
        {
          actorId: viewer.id,
          action: "register.transfer",
          targetType: "register-entry",
          detail: slug,
        },
        () => id,
        () => register.transfer(viewer, organisation._id, id, to),
      );
    },
    destroyRegisterEntry: async (_, { slug, id }, ctx) => {
      const { viewer, organisation, register } = await agent(ctx, slug);
      return audited(
        ctx.services.audit,
        {
          actorId: viewer.id,
          action: "register.destroy",
          targetType: "register-entry",
          detail: slug,
        },
        () => id,
        () => register.destroy(viewer, organisation, id),
      );
    },
  },
};
