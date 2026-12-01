import { ipKey } from "@/http/client-ip";
import type { Context } from "@/http/context";
import { tooMany } from "@/throttle/throttle.errors";

// What the public `verifyReceipt` calls first: one call against the client
// address's `receipt-check` budget (fails closed), so a public token check
// cannot be tried at scale. A spent budget, or a counter that cannot answer,
// is `throttle.errors.too-many` (429) with the wait.
export async function throttleReceiptCheck(
  ctx: Pick<Context, "ip" | "throttle">,
) {
  const verdict = await ctx.throttle.take("receipt-check", ipKey(ctx.ip));
  if (!verdict.allowed) throw tooMany(verdict.retryAfter);
}
