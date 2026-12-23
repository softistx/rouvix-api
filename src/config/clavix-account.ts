import type { Auth } from "@/auth/auth";
import type { ProfileOf } from "./clavix";

// The steps that bring the `accounts` row of a Clavix `sub` up to date, in the
// order `clavixViewerOf` runs them.
type Accounts = Auth["accounts"];
type Account = NonNullable<Awaited<ReturnType<Accounts["find"]>>>;

// The row of an unknown `sub`, made from the token's `email` or else from the
// Clavix profile. `null`: erased, unknown to Clavix or with no address.
// `opened` is called just before the row is written.
export async function openAccount(
  accounts: Accounts,
  claims: { sub: string; email: string | undefined; locale: "en" | "fr" },
  ports: { profileOf: ProfileOf; opened: () => void },
): Promise<Account | null> {
  const { sub, email, locale } = claims;
  if (await accounts.isErased(sub)) return null;
  const profile = email === undefined ? await ports.profileOf(sub) : undefined;
  if (profile === null) return null;
  const address = email ?? profile?.email;
  if (address === undefined || address.trim() === "") return null;
  ports.opened();
  const account = await accounts.upsertFromClaims(sub, {
    email: address,
    locale,
  });
  // `user.deleted` may have run since the check above: its tombstone is
  // written before its delete, so a row this upsert made back is seen here.
  if (await accounts.isErased(sub)) {
    await accounts.delete(sub);
    return null;
  }
  if (
    profile === undefined ||
    account.emailVerified === profile.emailVerified
  ) {
    return account;
  }
  const proved = await accounts.update(account, {
    emailVerified: profile.emailVerified,
  });
  return proved ?? account;
}

// A known row with the address and proof of its Clavix profile. A failed read
// or write keeps the row as it was: it never refuses the request.
export async function refreshAccount(
  accounts: Accounts,
  account: Account,
  sub: string,
  profileOf: ProfileOf,
): Promise<Account> {
  try {
    const profile = await profileOf(sub);
    const address = profile?.email.trim().toLowerCase();
    if (profile === null || address === undefined || address === "") {
      return account;
    }
    const { emailVerified } = profile;
    if (address === account.email && emailVerified === account.emailVerified) {
      return account;
    }
    const read = await accounts.update(account, {
      email: address,
      emailVerified,
    });
    return read ?? account;
  } catch (error) {
    console.error("clavix profile refresh failed", error);
    return account;
  }
}

// A claim, when the token carries one, beats the stored address and proof;
// a changed address never reads as verified under the old one. An absent
// claim leaves the stored proof alone, unless the address moved.
export async function reconcileClaims(
  accounts: Accounts,
  account: Account,
  claims: { email: string | undefined; verified: unknown },
): Promise<{ account: Account; emailVerified: boolean }> {
  const email = claims.email?.trim().toLowerCase();
  const moved = email !== undefined && email !== account.email;
  const emailVerified =
    typeof claims.verified === "boolean"
      ? claims.verified
      : moved
        ? false
        : account.emailVerified;
  if (!moved && account.emailVerified === emailVerified) {
    return { account, emailVerified };
  }
  const written = await accounts.update(account, {
    emailVerified,
    ...(moved && { email }),
  });
  return { account: written ?? account, emailVerified };
}
