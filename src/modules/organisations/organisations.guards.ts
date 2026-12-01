import type { Context } from "@/http/context";
import { tooMany } from "@/throttle/throttle.errors";

// What the operations that write an organisation call after their guard: one
// call against the account's daily budget (both fail closed). Registration is
// open to any account and a verification request puts documents in front of a
// moderator, so neither is left unbounded. A spent budget is
// `throttle.errors.too-many` (429) with the wait.
export async function throttleOrganisation(
  ctx: Pick<Context, "throttle">,
  scope: "organisation-write" | "verification-write",
  accountId: string,
) {
  const verdict = await ctx.throttle.take(scope, accountId);
  if (!verdict.allowed) throw tooMany(verdict.retryAfter);
}
