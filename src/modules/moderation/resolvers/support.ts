import type { Viewer } from "@/auth/access";
import { requireModerator, requirePlatformAdmin } from "@/auth/guards";
import type { Context } from "@/http/context";
import { notParticipant, sideOf } from "../../conversations";
import type { ReportTarget } from "../models";
import { requireReporter } from "../moderation.guards";

// The guard-then-services call of the moderators' operations: the moderator
// (a platform admin is one), and the services they use.
export async function moderatorServices(ctx: Context) {
  const viewer = await requireModerator(ctx);
  return { viewer, ...ctx.services };
}

// The signed-in reporter, counted against the daily budget.
export async function reporterServices(ctx: Context) {
  const viewer = await requireReporter(ctx);
  return { viewer };
}

// The same for the platform admin's: naming and removing moderators.
export async function adminOnlyServices(ctx: Context) {
  const viewer = await requirePlatformAdmin(ctx);
  return {
    viewer,
    moderation: ctx.services.moderation,
    moderationAccounts: ctx.services.moderationAccounts,
  };
}

// A report on a listing, an account or an organisation goes to the queue; one
// on a message goes through its conversation, whose sides alone may report it
// (an unknown message and one of another conversation answer the same).
export async function fileReport(
  ctx: Context,
  viewer: Viewer,
  input: { target: ReportTarget; targetId: string; reason: string },
) {
  if (input.target !== "MESSAGE") {
    await ctx.services.reports.file(viewer, input);
    return;
  }
  const { conversations } = ctx.services;
  const message = await conversations.messageById(input.targetId);
  const conversation =
    message === undefined
      ? undefined
      : await conversations.find(message.conversationId.toHexString());
  if (
    conversation === undefined ||
    (await sideOf(ctx.access, viewer, conversation)) === null
  ) {
    throw notParticipant();
  }
  await conversations.report(viewer, conversation, input.targetId);
}
