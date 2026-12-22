import { requireListingEditor, requirePlatformAdmin } from "@/auth/guards";
import type { Resolvers } from "@/generated/graphql/resolvers";
import { listingIdOf } from "@/modules/listings";
import { sideOf } from "./support";

// Every operation calls its guard first: the author of a listing (or its
// organisation's agents) reads and acts on its matches, the platform admin
// tunes the settings. A match shows the other listing through `PublicListing`,
// the masked resolvers of the listings module, and nothing else of it.
export const matchingResolvers: Resolvers = {
  // Only the author and its organisation's agents ever read a `Listing`, the
  // same people `matchesFor` answers: the count needs no guard of its own.
  Listing: {
    matchCount: (listing, _, ctx) => ctx.services.matches.countFor(listing),
  },
  Query: {
    matchesFor: async (_, { listingId }, ctx) => {
      const { listing } = await requireListingEditor(ctx, () =>
        ctx.services.listings.findLive(listingIdOf(listingId)),
      );
      return ctx.services.matches.forListing(listing);
    },
    matchingSettings: async (_, __, ctx) => {
      await requirePlatformAdmin(ctx);
      return ctx.services.matchingSettings.current();
    },
  },
  Mutation: {
    dismissMatch: async (_, { id }, ctx) =>
      ctx.services.matches.setSide(await sideOf(ctx, id), "DISMISSED"),
    markMatchSeen: async (_, { id }, ctx) =>
      ctx.services.matches.setSide(await sideOf(ctx, id), "SEEN"),
    updateMatchingSettings: async (_, { input }, ctx) => {
      await requirePlatformAdmin(ctx);
      const { threshold, ...weights } = input;
      return ctx.services.matchingSettings.update({
        threshold,
        weights: {
          text: weights.textWeight,
          distance: weights.distanceWeight,
          date: weights.dateWeight,
          attributes: weights.attributesWeight,
        },
      });
    },
  },
  Match: {
    id: ({ match }) => match._id.toHexString(),
    listingId: ({ match, side }) =>
      (side === "lost" ? match.lostId : match.foundId).toHexString(),
    score: ({ match }) => match.score,
    reasons: ({ match }) => match.reasons,
    status: (view, _, ctx) => ctx.services.matches.statusFor(view),
    listing: ({ other }) => other,
    createdAt: ({ match }) => match.createdAt,
  },
  MatchingSettings: {
    textWeight: (tuning) => tuning.weights.text,
    distanceWeight: (tuning) => tuning.weights.distance,
    dateWeight: (tuning) => tuning.weights.date,
    attributesWeight: (tuning) => tuning.weights.attributes,
  },
};
