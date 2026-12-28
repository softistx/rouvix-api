import type { OperatorAccounts } from "@softistx/alxia-operators";
import type { AppMongo } from "@/config/db";

// The app's accounts as @softistx/alxia-operators reads them: the key is
// Clavix's issuer and the account's `sub`. An account is active when it has a
// row that is neither suspended nor disabled. No name is given: the identity
// is Clavix's, read live.
export function operatorAccounts(
  mongo: AppMongo,
  issuer: string,
): OperatorAccounts {
  return {
    active: async (key) => {
      if (key.issuer !== issuer) return false;
      const account = await mongo.db.accounts.findById(key.subject);
      // `null` and a row written before these fields alike.
      return !!account && !account.suspendedAt && !account.disabledAt;
    },
    findByEmail: async (email) => {
      const account = await mongo.db.accounts.findFirst({
        email: email.toLowerCase(),
        emailVerified: true,
      });
      return account
        ? {
            issuer,
            subject: account._id,
            email: account.email,
            emailVerified: account.emailVerified,
          }
        : null;
    },
  };
}
