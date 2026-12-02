import { ipKey } from "@/http/client-ip";
import type { Context } from "@/http/context";
import { tooMany } from "./throttle.errors";

type SignInContext = Pick<Context, "ip" | "throttle">;

// Who a number is, in the counters: its sha256, so no counter key reads as a
// phone number. Not a secret (a number has little entropy): Redis is private to
// the VPS, and the key only keeps numbers out of logs and dumps.
export const phoneKey = (phone: string) =>
  new Bun.CryptoHasher("sha256").update(phone).digest("hex");

// What `requestSignInCode` calls first, before any lookup or any janus call:
// the address's budget, then the number's. Both fail closed, and a number
// known to nobody is counted exactly as one an account holds. A spent budget
// is `throttle.errors.too-many` (429).
export async function throttleSignInRequest(ctx: SignInContext, phone: string) {
  const client = await ctx.throttle.take("sign-in-client", ipKey(ctx.ip));
  if (!client.allowed) throw tooMany(client.retryAfter);
  const number = await ctx.throttle.take("sign-in-phone", phoneKey(phone));
  if (!number.allowed) throw tooMany(number.retryAfter);
}

// What `confirmSignInCode` calls first: the address's budget of codes tried,
// then the number's, so rotating addresses against one number still meets a
// bound. Both fail closed.
export async function throttleSignInConfirm(ctx: SignInContext, phone: string) {
  const client = await ctx.throttle.take("sign-in-confirm", ipKey(ctx.ip));
  if (!client.allowed) throw tooMany(client.retryAfter);
  const number = await ctx.throttle.take(
    "sign-in-confirm-phone",
    phoneKey(phone),
  );
  if (!number.allowed) throw tooMany(number.retryAfter);
}
