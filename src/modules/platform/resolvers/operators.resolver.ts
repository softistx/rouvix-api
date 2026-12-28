import { requireUser } from "@/auth/guards";
import type { Resolvers } from "@/generated/graphql/resolvers";
import { ipKey } from "@/http/client-ip";
import { tooMany } from "@/throttle/throttle.errors";
import { answered } from "../platform.errors";
import {
  requireFreshManager,
  requireOperator,
  throttleOperatorInvitation,
} from "../platform.guards";
import { apiRoleOf, invitationView, roleOfApi } from "../platform.utils";

// The operators and their invitations. Any operator reads them; only an owner
// who signed in recently changes them. Accepting counts the client's address
// first, then needs the session of the invited, verified address.
export const operatorResolvers: Resolvers = {
  Query: {
    operatorRole: async (_, __, ctx) => {
      const viewer = requireUser(ctx);
      const { console } = ctx.services.platform;
      const role = await console.operators.roleOf(console.keyOf(viewer.id));
      return role ? apiRoleOf(role) : null;
    },
    operators: async (_, __, ctx) => {
      const { viewer } = await requireOperator(ctx, "view");
      return ctx.services.platform.console.list(viewer.id);
    },
    operatorInvitations: async (_, __, ctx) => {
      await requireOperator(ctx, "view");
      const pending = await ctx.services.platform.console.operators.pending();
      return pending.map(invitationView);
    },
    platformLog: async (_, filter, ctx) => {
      const { viewer } = await requireOperator(ctx, "view");
      return ctx.services.platform.console.log(viewer.id, filter);
    },
  },
  Mutation: {
    inviteOperator: async (_, { email, role }, ctx) => {
      const { viewer } = await requireFreshManager(ctx, ctx.services.now());
      await throttleOperatorInvitation(ctx, viewer.id);
      const { console } = ctx.services.platform;
      return invitationView(
        await answered(() =>
          console.operators.invite(console.keyOf(viewer.id), {
            email,
            role: roleOfApi(role),
          }),
        ),
      );
    },
    resendOperatorInvitation: async (_, { id }, ctx) => {
      const { viewer } = await requireFreshManager(ctx, ctx.services.now());
      await throttleOperatorInvitation(ctx, viewer.id);
      const { console } = ctx.services.platform;
      return invitationView(
        await answered(() =>
          console.operators.resend(console.keyOf(viewer.id), id),
        ),
      );
    },
    revokeOperatorInvitation: async (_, { id }, ctx) => {
      const { viewer } = await requireFreshManager(ctx, ctx.services.now());
      const { console } = ctx.services.platform;
      return answered(() =>
        console.operators.revokeInvitation(console.keyOf(viewer.id), id),
      );
    },
    acceptOperatorInvitation: async (_, { token }, ctx) => {
      const verdict = await ctx.throttle.take("operator-accept", ipKey(ctx.ip));
      if (!verdict.allowed) throw tooMany(verdict.retryAfter);
      const viewer = requireUser(ctx);
      const { console } = ctx.services.platform;
      const operator = await console.accept(token, {
        subject: viewer.id,
        email: viewer.email,
        emailVerified: viewer.emailVerified,
      });
      return console.view(operator, viewer.id);
    },
    changeOperatorRole: async (_, { id, role }, ctx) => {
      const { viewer } = await requireFreshManager(ctx, ctx.services.now());
      const { console } = ctx.services.platform;
      const operator = await answered(() =>
        console.operators.changeRole(
          console.keyOf(viewer.id),
          id,
          roleOfApi(role),
        ),
      );
      return console.view(operator, viewer.id);
    },
    revokeOperator: async (_, { id }, ctx) => {
      const { viewer } = await requireFreshManager(ctx, ctx.services.now());
      const { console } = ctx.services.platform;
      return answered(() =>
        console.operators.revoke(console.keyOf(viewer.id), id),
      );
    },
  },
};
