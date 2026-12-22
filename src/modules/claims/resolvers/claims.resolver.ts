import { requireDeclarant, requireUser } from "@/auth/guards";
import type { Resolvers } from "@/generated/graphql/resolvers";
import { throttleClaimWrite } from "../claims.guards";
import { claimantOf, deciderOf, reviewerOf } from "./support";

// Every operation calls its guard first: the claimant's own (`requireUser`,
// then a public listing that is not theirs), the finder's (an editor of the
// listing). A claimant never reads the finder's answers, a finder never reads
// who the claimant is, and no one reads the digits: only whether they matched.
// The selfie's key is shown to the listing's editors once the digits matched.
export const claimResolvers: Resolvers = {
  Query: {
    claimRequirements: async (_, { listingId }, ctx) => {
      const { listing } = await claimantOf(ctx, listingId);
      return ctx.services.claims.requirements(listing);
    },
    myClaims: (_, __, ctx) => ctx.services.claims.mine(requireUser(ctx)),
    listingClaims: async (_, { listingId }, ctx) => {
      await reviewerOf(ctx, listingId);
      return ctx.services.claims.ofListing(listingId);
    },
  },
  Mutation: {
    createClaim: async (_, { input }, ctx) => {
      await throttleClaimWrite(ctx, requireUser(ctx).id);
      const { viewer, listing } = await claimantOf(
        ctx,
        input.listingId,
        requireDeclarant,
      );
      return ctx.services.claims.create(viewer, listing, input);
    },
    withdrawClaim: (_, { id }, ctx) =>
      ctx.services.claims.withdraw(requireUser(ctx), id),
    acceptClaim: async (_, { id }, ctx) => {
      const { viewer, claim } = await deciderOf(ctx, id);
      return ctx.services.claims.decide(viewer, claim, "ACCEPTED");
    },
    rejectClaim: async (_, { id }, ctx) => {
      const { viewer, claim } = await deciderOf(ctx, id);
      return ctx.services.claims.decide(viewer, claim, "REJECTED");
    },
  },
  Claim: {
    id: (claim) => claim._id.toHexString(),
    listingId: (claim) => claim.listingId.toHexString(),
    listing: (claim, _, ctx) => ctx.services.claims.listingOf(claim),
  },
  ClaimedListing: {
    id: (listing) => listing._id.toHexString(),
    title: (listing) => (listing.documentType === null ? listing.title : null),
  },
  ClaimReview: {
    id: (claim) => claim._id.toHexString(),
    selfieKey: (claim) =>
      claim.digitsMatched === true ? claim.selfieKey : null,
  },
};
