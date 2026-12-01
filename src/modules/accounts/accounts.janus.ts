import { JanusError } from "@softistx/janus";
import type { Auth } from "@/auth/auth";

type Accounts = Auth["accounts"];
export type AccountUser = NonNullable<Awaited<ReturnType<Accounts["find"]>>>;
type NewAccount = Parameters<Accounts["create"]>[0];

// The account holding `phone` (E.164), made from `fields` when nobody does.
// A janus type identified by its phone has no lookup by number (a code is the
// way in), so the one place that needs it, a script or a spec making an
// account without a code, creates first and, when the number is taken, asks
// janus for a code only to read its holder: nothing is sent, the code is spent
// by the next one. `created` is whether this call made it.
export async function findOrCreateByPhone(
  accounts: Accounts,
  phone: string,
  fields: NewAccount,
): Promise<{ account: AccountUser; created: boolean } | null> {
  try {
    return { account: await accounts.create(fields), created: true };
  } catch (error) {
    if (!(error instanceof JanusError) || error.code !== "LOGIN_TAKEN") {
      throw error;
    }
  }
  const issued = await accounts.phoneCode.request(phone);
  return issued?.user ? { account: issued.user, created: false } : null;
}
