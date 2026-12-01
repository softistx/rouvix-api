import type { Context } from "@/http/context";
import { tooMany } from "@/throttle/throttle.errors";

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
