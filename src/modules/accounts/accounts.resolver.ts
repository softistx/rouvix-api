import { pictureVersionOf } from "@softistx/alxia-clavix/picture";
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
    // The identity is Clavix's, read live (cached 5 minutes): another account's
    // name is read this way for the moderators' lookups.
    displayName: async (account, _, ctx) =>
      (await ctx.services.identity.of(account.id)).name,
    // Only the holder reads the number and the address in full. `Account` is
    // otherwise reached through the moderators' lookups (guarded), which read
    // the number masked and no address.
    phone: (account, _, ctx) =>
      account.phone === null || ctx.viewer?.id === account.id
        ? account.phone
        : maskPhone(account.phone, ctx.services.countryDirectory),
    email: (account, _, ctx) =>
      ctx.viewer?.id === account.id ? account.email : null,
    // Another account's name parts are not read through this type.
    givenName: async (account, _, ctx) =>
      ctx.viewer?.id === account.id
        ? (await ctx.services.identity.of(account.id)).givenName
        : null,
    familyName: async (account, _, ctx) =>
      ctx.viewer?.id === account.id
        ? (await ctx.services.identity.of(account.id)).familyName
        : null,
    // The photo goes with the name: whoever reaches an `Account` sees both
    // (the holder, and the moderators' guarded lookups).
    hasPicture: async (account, _, ctx) =>
      (await ctx.services.identity.of(account.id)).pictureUrl !== null,
    pictureVersion: async (account, _, ctx) =>
      pictureVersionOf((await ctx.services.identity.of(account.id)).pictureUrl),
    trustScore: (account, _, ctx) => ctx.services.trust.scoreOf(account.id),
    emailVerified: (account) => account.emailVerified,
    // Clavix's locale when it holds one, else the app's own.
    locale: async (account, _, ctx) => {
      const held =
        ctx.viewer?.id === account.id
          ? (await ctx.services.identity.of(account.id)).locale
          : null;
      return (held ?? account.locale) === "en" ? "EN" : "FR";
    },
  },
};
