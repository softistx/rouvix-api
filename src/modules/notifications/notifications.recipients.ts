import type { Recipients } from "@softistx/notify";
import type { Auth } from "@/auth/auth";

export interface RecipientDeps {
  accounts: Pick<Auth["accounts"], "find">;
  // Clavix's issuer: a recipient of another one is not ours.
  issuer: string;
}

// Who a notice is delivered to: the account's language, its address once
// verified, and nothing at all (no push, no mail) while it is suspended or
// disabled. The in-app notice is recorded either way.
export function accountRecipients({
  accounts,
  issuer,
}: RecipientDeps): Recipients {
  return {
    async contact({ iss, sub }) {
      if (iss !== issuer) return null;
      const account = await accounts.find(sub);
      if (account === null) return null;
      return {
        locale: account.locale ?? "fr",
        email:
          account.email && account.emailVerified ? account.email : undefined,
        canReceive: !account.suspendedAt && !account.disabledAt,
      };
    },
  };
}
