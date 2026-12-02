import { JanusError } from "@softistx/janus";
import type { Auth } from "@/auth/auth";

type Accounts = Auth["accounts"];
export type AccountUser = NonNullable<Awaited<ReturnType<Accounts["find"]>>>;
type NewAccount = Parameters<Accounts["create"]>[0];

// The account holding the e-mail address `fields.email`, made from `fields`
// when nobody does: the one place that needs it, a script or a spec making an
// account without a password or a link. janus normalises the address, so the
// lookup that follows a taken login finds the holder; nothing is mailed.
// `created` is whether this call made it; `null` when the holder is inactive
// (janus gives no inactive account: the app suspends, it never deactivates).
export async function findOrCreateByEmail(
  accounts: Accounts,
  fields: NewAccount,
): Promise<{ account: AccountUser; created: boolean } | null> {
  try {
    return { account: await accounts.create(fields), created: true };
  } catch (error) {
    if (!(error instanceof JanusError) || error.code !== "LOGIN_TAKEN") {
      throw error;
    }
  }
  const account = await accounts.findByEmail(fields.email);
  return account === null ? null : { account, created: false };
}
