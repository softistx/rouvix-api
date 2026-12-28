import { requireUser, requireWritable } from "@/auth/guards";
import type { Context } from "@/http/context";
import { notParticipant } from "../conversations.errors";
import { sideOf } from "../conversations.guards";
import type { MessageDocument } from "../services";

// The guard-then-services call of every chat operation: the signed-in account
// and the conversation it is a side of. Any other conversation, existing or
// not, is `conversations.errors.not-participant`. A chat that failed to open
// after an accept is healed by `myConversations` only (`healChats`, which the
// UI calls first); a lookup miss never searches.
export async function conversationOf(ctx: Context, conversationId: string) {
  const viewer = requireUser(ctx);
  const conversation = await ctx.services.conversations.find(conversationId);
  const side = conversation && (await sideOf(ctx.access, viewer, conversation));
  if (!conversation || !side) throw notParticipant();
  // The finder side acts for the organisation; the claimant for themselves.
  if (side === "FINDER") await requireWritable(ctx, conversation.orgId);
  return { viewer, conversation };
}

// The viewer's conversations, after the chats of their accepted claims that
// failed to open are healed.
export async function conversationsOf(ctx: Context) {
  const viewer = requireUser(ctx);
  await ctx.services.claims.healChats(viewer);
  return ctx.services.conversations.mine(viewer);
}

// Whether the viewer's side wrote the message: the viewer themselves, or, for
// a message sent for an organisation, any agent of it.
export async function isMine(ctx: Context, message: MessageDocument) {
  const viewer = requireUser(ctx);
  if (message.senderId === viewer.id) return true;
  return (
    message.asOrgId !== null &&
    (await ctx.access.isOrgAgent(viewer, message.asOrgId))
  );
}
