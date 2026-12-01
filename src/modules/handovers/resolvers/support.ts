import type { Context } from "@/http/context";
import { conversationOf } from "@/modules/conversations/resolvers/support";
import { listingIdOf } from "@/modules/listings";
import { notProposed } from "../handovers.errors";

// The guard-then-services call of a handover operation on its conversation:
// the signed-in account, a side of it, and the handover already proposed.
export async function handoverOf(ctx: Context, conversationId: string) {
  const { viewer, conversation } = await conversationOf(ctx, conversationId);
  const handover = await ctx.services.handovers.ofConversation(conversation);
  if (handover === undefined) throw notProposed();
  return { viewer, conversation, handover };
}

// The guard-then-services call of the places suggestion: a side of the
// conversation, and the listing it is about.
export async function listingOfConversation(ctx: Context, id: string) {
  const { viewer, conversation } = await conversationOf(ctx, id);
  const listing = await ctx.services.listings.find(
    listingIdOf(conversation.listingId.toHexString()),
  );
  if (listing === undefined) throw notProposed();
  return { viewer, conversation, listing };
}
