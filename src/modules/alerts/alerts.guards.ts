import type { Context } from "@/http/context";
import { tooManyAlerts } from "./alerts.errors";

// What `createAlert` calls first, after the sign-in check: one call against
// the account's daily budget of saved alerts (fails closed). A spent budget is
// `alerts.errors.too-many-alerts` (429).
export async function throttleAlertWrite(
  ctx: Pick<Context, "throttle">,
  accountId: string,
) {
  const verdict = await ctx.throttle.take("alert-write", accountId);
  if (!verdict.allowed) throw tooManyAlerts(verdict.retryAfter);
}
