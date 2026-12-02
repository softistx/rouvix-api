import type { ObjectId } from "mongodb";
import type { Access, Viewer } from "@/auth/access";
import type { Context } from "@/http/context";
import { tooMany } from "@/throttle/throttle.errors";
import { ownSide, type Side, type Sides } from "./conversations.utils";

// What `sendMessage` calls first, after the sign-in check: one call against
// the account's hourly budget of messages (fails closed). A spent budget is
// `throttle.errors.too-many` (429) with the wait.
export async function throttleMessageWrite(
  ctx: Pick<Context, "throttle">,
  accountId: string,
) {
  const verdict = await ctx.throttle.take("message-write", accountId);
  if (!verdict.allowed) throw tooMany(verdict.retryAfter);
}

// What `reportMessage` calls first, after the sign-in check: one call against
// the account's daily budget of reports (fails closed).
export async function throttleReportWrite(
  ctx: Pick<Context, "throttle">,
  accountId: string,
) {
  const verdict = await ctx.throttle.take("report-write", accountId);
  if (!verdict.allowed) throw tooMany(verdict.retryAfter);
}

// The side of a conversation (or of a handover, which has the same sides) the
// viewer is on, or null for an outsider. When the item is in an organisation's
// register (`orgId`), the finder side is only its agents, asked of janus now:
// the account that accepted the claim keeps nothing once removed. Otherwise
// the accounts themselves. The one place the rule is written.
export async function sideOf(
  access: Pick<Access, "isOrgAgent">,
  viewer: Viewer,
  sides: Sides & { orgId: ObjectId | null },
): Promise<Side | null> {
  if (sides.orgId === null) return ownSide(sides, viewer.id);
  if (sides.claimantId === viewer.id) return "CLAIMANT";
  return (await access.isOrgAgent(viewer, sides.orgId)) ? "FINDER" : null;
}
