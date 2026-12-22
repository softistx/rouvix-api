import type { Context } from "@/http/context";
import { tooMany } from "@/throttle/throttle.errors";

// What `reissueHandoverCode` calls after its participant guard: one call
// against the account's daily `handover-write` budget (fails closed), so a lost
// code can be replaced but never guessed at by reissuing. A spent budget is
// `throttle.errors.too-many` (429) with the wait.
export async function throttleCodeReissue(
  ctx: Pick<Context, "throttle">,
  accountId: string,
) {
  const verdict = await ctx.throttle.take("handover-write", accountId);
  if (!verdict.allowed) throw tooMany(verdict.retryAfter);
}

// What `proposeHandover` and `counterHandover` call after their participant
// guard: both tell the other side, so they share one `proposal-write` budget
// (fails closed). A spent one is `throttle.errors.too-many` (429).
export async function throttleProposal(
  ctx: Pick<Context, "throttle">,
  accountId: string,
) {
  const verdict = await ctx.throttle.take("proposal-write", accountId);
  if (!verdict.allowed) throw tooMany(verdict.retryAfter);
}
