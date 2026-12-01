import type { Resolvers } from "@/generated/graphql/resolvers";
import { throttleReceiptCheck } from "../documents.guards";
import { declarationText } from "../documents.utils";
import { authorOf, readableListing } from "./support";

// Every operation calls its guard first: the author's (`authorOf`), the
// visitor's address count (`readableListing`, `throttleReceiptCheck`). The
// public check and the poster return nothing of the holder, the number or the
// place: `documents.schema.spec.ts` guards it.
export const documentResolvers: Resolvers = {
  Query: {
    verifyReceipt: async (_, { reference, token }, ctx) => {
      await throttleReceiptCheck(ctx);
      return ctx.services.receipts.verify(reference, token);
    },
    posterData: async (_, { listingId }, ctx) =>
      ctx.services.posters.of(await readableListing(ctx, listingId)),
  },
  Mutation: {
    lossReceipt: async (_, { listingId }, ctx) => {
      const { viewer, listing } = await authorOf(ctx, listingId);
      return ctx.services.receipts.issue(viewer, listing);
    },
  },
  LossReceipt: {
    declaration: () => declarationText(),
    facts: (receipt) => receipt.facts,
  },
};
