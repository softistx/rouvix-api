import { requirePlatformAdmin, requireUser } from "@/auth/guards";
import type { Resolvers } from "@/generated/graphql/resolvers";
import { i18n } from "@/i18n";
import { audited } from "@/modules/moderation";
import { fromGeoJson } from "@/shared/geo";
import { throttleVisitor } from "@/throttle";
import { safePlaceIdOf } from "../config.errors";
import { languageOf } from "../config.utils";
import { shownText } from "../rules";
import { includingInactive, localizedLabels } from "./support";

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
    labelTranslation: async (_, __, ctx) => {
      await requirePlatformAdmin(ctx);
      return ctx.services.labelTranslationStatus();
    },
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
        () => ctx.services.countries.set(input, languageOf(i18n.language())),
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
          ctx.services.categories.set(
            { ...input, parent: input.parent ?? null },
            languageOf(i18n.language()),
          ),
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
    name: (country) =>
      shownText(country.texts ?? [], languageOf(i18n.language())),
    labels: (country) => localizedLabels(country.texts),
  },
  Category: {
    key: (category) => category._id,
    label: (category) =>
      shownText(category.texts ?? [], languageOf(i18n.language())),
    labels: (category) => localizedLabels(category.texts),
  },
  SafePlace: {
    id: (place) => place._id.toHexString(),
    location: (place) => fromGeoJson(place.location),
  },
};
