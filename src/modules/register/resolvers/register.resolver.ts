import { requireOrgAgent } from "@/auth/guards";
import type { Resolvers } from "@/generated/graphql/resolvers";
import type { Context } from "@/http/context";
import { dateString } from "@/modules/listings";

// The guard-then-service call of every operation: an agent of the
// organisation the slug names (404 for an unknown one and for one the viewer
// is no member of alike), then the register. Every entry is read through the
// organisation's scope, so another organisation's id is `entry-not-found`.
async function agent(ctx: Context, slug: string) {
  const { viewer, organisation } = await requireOrgAgent(ctx, slug);
  return { viewer, organisation, register: ctx.services.register };
}

// The register is private: no operation here is public, and an event's `by` is
// an account the organisation's own agents may see.
export const registerResolvers: Resolvers = {
  RegisterEntry: {
    id: (entry) => entry._id.toHexString(),
    listingId: (entry) => entry.listingId?.toHexString() ?? null,
    foundAt: (entry) => dateString(entry.foundAt),
  },
  Query: {
    registerEntries: async (_, { slug, status, first, after }, ctx) => {
      const { organisation, register } = await agent(ctx, slug);
      return register.list(organisation._id, { first, after }, status);
    },
    registerEntry: async (_, { slug, id }, ctx) => {
      const { organisation, register } = await agent(ctx, slug);
      return register.get(organisation._id, id);
    },
  },
  Mutation: {
    receiveRegisterItem: async (_, { slug, input }, ctx) => {
      const { viewer, organisation, register } = await agent(ctx, slug);
      return register.intake(viewer, organisation._id, input);
    },
    updateRegisterEntry: async (_, { slug, id, input, version }, ctx) => {
      const { viewer, organisation, register } = await agent(ctx, slug);
      return register.edit(viewer, organisation._id, id, input, version);
    },
    publishRegisterEntry: async (_, { slug, id, input }, ctx) => {
      const { viewer, organisation, register } = await agent(ctx, slug);
      return register.publish(viewer, organisation, id, input);
    },
    handOverRegisterEntry: async (_, { slug, id, handoverId, code }, ctx) => {
      const { viewer, organisation, register } = await agent(ctx, slug);
      return register.handOver(viewer, organisation._id, id, handoverId, code);
    },
    transferRegisterEntry: async (_, { slug, id, to }, ctx) => {
      const { viewer, organisation, register } = await agent(ctx, slug);
      return register.transfer(viewer, organisation._id, id, to);
    },
    destroyRegisterEntry: async (_, { slug, id }, ctx) => {
      const { viewer, organisation, register } = await agent(ctx, slug);
      return register.destroy(viewer, organisation, id);
    },
  },
};
