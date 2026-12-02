import { requireUser, requireViewer } from "@/auth/guards";
import type { Resolvers } from "@/generated/graphql/resolvers";
import {
  throttleCredentials,
  throttleReset,
  throttleSignInConfirm,
  throttleSignInRequest,
  throttleSignUp,
  throttleToken,
} from "@/throttle";

// The `Viewer` is the viewer document itself, the `Account` too: `Account` is
// reachable through `Viewer.account` only, so it is always the caller's own.
// The sign-in operations are public: each counts the client's address (and the
// number, to ask a code) first, failing closed, before any janus call.
export const accountResolvers: Resolvers = {
  Query: {
    viewer: (_, __, ctx) => ctx.viewer,
  },
  Mutation: {
    requestSignInCode: async (_, args, ctx) => {
      const { signIn } = ctx.services;
      const phone = signIn.phoneOf(args.phone);
      await throttleSignInRequest(ctx, phone);
      return signIn.request({
        phone,
        channel: args.channel,
        language: ctx.language === "en" ? "en" : "fr",
      });
    },
    confirmSignInCode: async (_, args, ctx) => {
      const { signIn } = ctx.services;
      const phone = signIn.phoneOf(args.phone);
      await throttleSignInConfirm(ctx, phone);
      return signIn.confirm({
        phone,
        code: args.code,
        challenge: args.challenge,
        displayName: args.displayName ?? null,
        language: ctx.language === "en" ? "en" : "fr",
      });
    },
    signUpWithEmail: async (_, args, ctx) => {
      await throttleSignUp(ctx, args.email);
      return ctx.services.credentials.signUp({
        email: args.email,
        password: args.password,
        displayName: args.displayName,
        language: ctx.language === "en" ? "en" : "fr",
      });
    },
    signInWithPassword: async (_, args, ctx) => {
      await throttleCredentials(ctx, args.email);
      return ctx.services.credentials.signIn(args);
    },
    requestEmailVerification: (_, __, ctx) =>
      ctx.services.credentials.requestVerification(requireUser(ctx)),
    verifyEmail: async (_, { token }, ctx) => {
      await throttleToken(ctx);
      return ctx.services.credentials.verifyEmail(token);
    },
    requestPasswordReset: async (_, { email }, ctx) => {
      await throttleReset(ctx, email);
      return ctx.services.credentials.requestReset(
        email,
        ctx.language === "en" ? "en" : "fr",
      );
    },
    resetPassword: async (_, args, ctx) => {
      await throttleToken(ctx);
      return ctx.services.credentials.resetPassword(args.token, args.password);
    },
    signOut: (_, __, ctx) => ctx.services.signIn.signOut(requireViewer(ctx)),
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
