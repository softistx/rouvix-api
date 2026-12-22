import { requireUser } from "@/auth/guards";
import type { Resolvers } from "@/generated/graphql/resolvers";
import { fromGeoJson } from "@/modules/config";
import { throttleAlertWrite } from "../alerts.guards";

// Every operation is the signed-in account's own and calls `requireUser`
// first. A document alert returns no hash and no text: only whether the name
// and the ending were given.
export const alertResolvers: Resolvers = {
  Query: {
    myAlerts: (_, __, ctx) => ctx.services.alerts.list(requireUser(ctx).id),
  },
  Mutation: {
    createAlert: async (_, { input }, ctx) => {
      const viewer = requireUser(ctx);
      await throttleAlertWrite(ctx, viewer.id);
      return ctx.services.alerts.create(viewer, {
        ...input,
        place: input.place,
      });
    },
    updateAlert: async (_, { id, input }, ctx) => {
      const viewer = requireUser(ctx);
      await throttleAlertWrite(ctx, viewer.id);
      return ctx.services.alerts.update(viewer, id, input);
    },
    deleteAlert: (_, { id }, ctx) =>
      ctx.services.alerts.remove(requireUser(ctx), id),
  },
  SavedAlert: {
    id: (alert) => alert._id.toHexString(),
    hasHolderName: (alert) => alert.holderHash !== null,
    hasIdNumberLast4: (alert) => alert.last4Hash !== null,
    place: (alert) =>
      alert.place && {
        point: fromGeoJson(alert.place.point),
        radiusM: alert.place.radiusM,
      },
  },
};
