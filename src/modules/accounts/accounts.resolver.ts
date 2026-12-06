import { requireUser } from "@/auth/guards";
import type { Resolvers } from "@/generated/graphql/resolvers";
import { maskPhone } from "@/shared/phone";

// The `Viewer` is the viewer document itself, the `Account` too: `Account` is
// the caller's own through `Viewer.account`, or another's through the
// moderators' lookups, where `phone` is masked and `email` null.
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
    // Only the holder reads the number and the address in full. `Account` is
    // otherwise reached through the moderators' lookups (guarded), which read
    // the number masked and no address.
    phone: (account, _, ctx) =>
      account.phone === null || ctx.viewer?.id === account.id
        ? account.phone
        : maskPhone(account.phone),
    email: (account, _, ctx) =>
      ctx.viewer?.id === account.id ? account.email : null,
    // Another account's name parts and photo are not read through this type.
    givenName: (account, _, ctx) =>
      ctx.viewer?.id === account.id ? account.givenName : null,
    familyName: (account, _, ctx) =>
      ctx.viewer?.id === account.id ? account.familyName : null,
    hasPicture: (account, _, ctx) =>
      ctx.viewer?.id === account.id && account.pictureUrl !== null,
    trustScore: (account, _, ctx) => ctx.services.trust.scoreOf(account.id),
    emailVerified: (account) => account.emailVerified,
    locale: (account) => (account.locale === "en" ? "EN" : "FR"),
  },
};
