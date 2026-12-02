import { requirePlatformAdmin, requireUser } from "@/auth/guards";
import type { Resolvers } from "@/generated/graphql/resolvers";
import { i18n } from "@/i18n";
import { audited } from "@/modules/moderation";
import { throttleVisitor } from "@/throttle";
import { safePlaceIdOf } from "../config.errors";
import { fromGeoJson, labelIn } from "../config.utils";
import { includingInactive } from "./support";

export const configResolvers: Resolvers = {
  Query: {
    countries: async (_, { includeInactive }, ctx) =>
      ctx.services.countries.list(
        await includingInactive(ctx, includeInactive),
      ),
    country: async (_, { code }, ctx) => {
      const country = await ctx.services.countries.active(code);
      return country ?? null;
    },
    categories: async (_, { includeInactive }, ctx) =>
      ctx.services.categories.list(
        await includingInactive(ctx, includeInactive),
      ),
    safePlaces: (_, { countryCode, city, first, after }, ctx) =>
      ctx.services.safePlaces.list({ countryCode, city }, { first, after }),
    safePlacesNear: async (_, { point, radiusM, first, countryCode }, ctx) => {
      await throttleVisitor(ctx);
      return ctx.services.safePlaces.near(point, {
        radiusM,
        first,
        countryCode,
      });
    },
    geocode: (_, { query, countryCode, first }, ctx) => {
      requireUser(ctx);
      return ctx.services.geocoding.search(query, {
        countryCode,
        limit: first,
      });
    },
    reverseGeocode: async (_, { point }, ctx) => {
      requireUser(ctx);
      return ctx.services.geocoding.reverse(point);
    },
  },
  Mutation: {
    setCountry: async (_, { input }, ctx) => {
      const admin = await requirePlatformAdmin(ctx);
      return audited(
        ctx.services.audit,
        {
          actorId: admin.id,
          action: "config.country.set",
          targetType: "country",
        },
        () => input.code,
        () => ctx.services.countries.set(input),
      );
    },
    setCategory: async (_, { input }, ctx) => {
      const admin = await requirePlatformAdmin(ctx);
      return audited(
        ctx.services.audit,
        {
          actorId: admin.id,
          action: "config.category.set",
          targetType: "category",
        },
        () => input.key,
        () =>
          ctx.services.categories.set({
            ...input,
            parent: input.parent ?? null,
          }),
      );
    },
    createSafePlace: async (_, { input }, ctx) => {
      const admin = await requirePlatformAdmin(ctx);
      return audited(
        ctx.services.audit,
        {
          actorId: admin.id,
          action: "config.safe-place.create",
          targetType: "safe-place",
        },
        (place) => place._id.toHexString(),
        () =>
          ctx.services.safePlaces.create({
            ...input,
            hours: input.hours ?? null,
          }),
      );
    },
    updateSafePlace: async (_, { id, input, version }, ctx) => {
      const admin = await requirePlatformAdmin(ctx);
      return audited(
        ctx.services.audit,
        {
          actorId: admin.id,
          action: "config.safe-place.update",
          targetType: "safe-place",
        },
        () => id,
        () =>
          ctx.services.safePlaces.update(
            safePlaceIdOf(id),
            { ...input, hours: input.hours ?? null },
            version,
          ),
      );
    },
    deleteSafePlace: async (_, { id }, ctx) => {
      const admin = await requirePlatformAdmin(ctx);
      return audited(
        ctx.services.audit,
        {
          actorId: admin.id,
          action: "config.safe-place.delete",
          targetType: "safe-place",
        },
        () => id,
        () => ctx.services.safePlaces.remove(safePlaceIdOf(id)),
      );
    },
  },
  Country: {
    code: (country) => country._id,
    name: (country) => labelIn(country.names, i18n.language()),
  },
  Category: {
    key: (category) => category._id,
    label: (category) => labelIn(category.labels, i18n.language()),
  },
  SafePlace: {
    id: (place) => place._id.toHexString(),
    location: (place) => fromGeoJson(place.location),
  },
};
