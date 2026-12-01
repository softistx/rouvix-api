import { requireUser } from "@/auth/guards";
import type { Context } from "@/http/context";
import { notParticipant } from "../conversations.errors";
import { isParticipant } from "../conversations.utils";

// The guard-then-services call of every chat operation: the signed-in account
// and the conversation it is a side of. Any other conversation, existing or
// not, is `conversations.errors.not-participant`. A chat that failed to open
// after an accept is opened here (`healChats`) when it is looked for in vain.
// `myConversations` heals the same way.
export async function conversationOf(ctx: Context, conversationId: string) {
  const viewer = requireUser(ctx);
  let conversation = await ctx.services.conversations.find(conversationId);
  if (conversation === undefined) {
    await ctx.services.claims.healChats(viewer);
    conversation = await ctx.services.conversations.find(conversationId);
  }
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
