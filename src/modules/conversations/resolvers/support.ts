import { requireUser } from "@/auth/guards";
import type { Context } from "@/http/context";
import { notParticipant } from "../conversations.errors";
import { isParticipant } from "../conversations.utils";

// The guard-then-services call of every chat operation: the signed-in account
// and the conversation it is a side of. Any other conversation, existing or
// not, is `conversations.errors.not-participant`. A chat that failed to open
// after an accept is healed by `myConversations` only (`healChats`, which the
// UI calls first); a lookup miss never searches.
export async function conversationOf(ctx: Context, conversationId: string) {
  const viewer = requireUser(ctx);
  const conversation = await ctx.services.conversations.find(conversationId);
  if (conversation === undefined || !isParticipant(conversation, viewer.id)) {
    throw notParticipant();
  }
  return { viewer, conversation };
}

// The viewer's conversations, after the chats of their accepted claims that
// failed to open are healed.
export async function conversationsOf(ctx: Context) {
  const viewer = requireUser(ctx);
  await ctx.services.claims.healChats(viewer);
  return ctx.services.conversations.mine(viewer);
}
