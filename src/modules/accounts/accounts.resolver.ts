import { requireUser } from "@/auth/guards";
import type { Resolvers } from "@/generated/graphql/resolvers";

// The `Viewer` is the viewer document itself, the `Account` too: `Account` is
// reachable through `Viewer.account` only, so it is always the caller's own.
// Signing in is Clavix's: the API only verifies the access token it issued.
export const accountResolvers: Resolvers = {
  Query: {
    viewer: (_, __, ctx) => ctx.viewer,
  },
  Mutation: {
    updateProfile: (_, { input }, ctx) =>
      ctx.services.profile.update(requireUser(ctx), input),
  },
  Viewer: {
    account: (viewer) => viewer,
    roles: (viewer, _, ctx) => ctx.services.accounts.roles(viewer),
  },
  Account: {
    displayName: (account) => account.name,
    trustScore: (account, _, ctx) => ctx.services.trust.scoreOf(account.id),
    emailVerified: (account) => account.emailVerified,
    locale: (account) => (account.locale === "en" ? "EN" : "FR"),
  },
};
