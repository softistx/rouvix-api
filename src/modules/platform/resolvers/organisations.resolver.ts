import type { Resolvers } from "@/generated/graphql/resolvers";
import {
  requireOperator,
  throttleOperatorInvitation,
} from "../platform.guards";

// The organisations as the console sees them. Any operator reads; an owner or
// an admin changes.
export const platformOrganisationResolvers: Resolvers = {
  Query: {
    platformOrganisations: async (_, { filter, first, after }, ctx) => {
      await requireOperator(ctx, "view");
      return ctx.services.platform.organisations.list(filter ?? {}, {
        first,
        after,
      });
    },
    platformOrganisation: async (_, { id }, ctx) => {
      await requireOperator(ctx, "view");
      return ctx.services.platform.organisations.find(id);
    },
  },
  Mutation: {
    createPlatformOrganisation: async (_, { input }, ctx) => {
      const { by } = await requireOperator(ctx, "tenants");
      const { changes, organisations } = ctx.services.platform;
      const id = await changes.create(by, input, ctx.language);
      return organisations.find(id);
    },
    resendPlatformOrganisationInvitation: async (
      _,
      { id, adminEmail },
      ctx,
    ) => {
      const { by } = await requireOperator(ctx, "tenants");
      await throttleOperatorInvitation(ctx, by.accountId);
      const { changes, organisations } = ctx.services.platform;
      await changes.resendInvitation(by, id, adminEmail, ctx.language);
      return organisations.find(id);
    },
    suspendOrganisation: async (_, { id }, ctx) => {
      const { by } = await requireOperator(ctx, "tenants");
      await ctx.services.platform.changes.suspend(by, id);
      return ctx.services.platform.organisations.find(id);
    },
    restoreOrganisation: async (_, { id }, ctx) => {
      const { by } = await requireOperator(ctx, "tenants");
      await ctx.services.platform.changes.restore(by, id);
      return ctx.services.platform.organisations.find(id);
    },
    setOrganisationPlan: async (_, { id, plan }, ctx) => {
      const { by } = await requireOperator(ctx, "tenants");
      await ctx.services.platform.changes.setPlan(by, id, plan);
      return ctx.services.platform.organisations.find(id);
    },
    setOrganisationQuotas: async (_, { id, quotas }, ctx) => {
      const { by } = await requireOperator(ctx, "tenants");
      await ctx.services.platform.changes.setQuotas(by, id, quotas);
      return ctx.services.platform.organisations.find(id);
    },
  },
};
