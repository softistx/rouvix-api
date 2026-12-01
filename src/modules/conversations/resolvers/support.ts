import { requireUser } from "@/auth/guards";
import type { Context } from "@/http/context";
import { notParticipant } from "../conversations.errors";
import { isParticipant } from "../conversations.utils";

// The guard-then-services call of every chat operation: the signed-in account
// and the conversation it is a side of. Any other conversation, existing or
// not, is `conversations.errors.not-participant`.
export async function conversationOf(ctx: Context, conversationId: string) {
  const viewer = requireUser(ctx);
  const conversation = await ctx.services.conversations.find(conversationId);
  if (conversation === undefined || !isParticipant(conversation, viewer.id)) {
    throw notParticipant();
  }
  return { viewer, conversation };
}
