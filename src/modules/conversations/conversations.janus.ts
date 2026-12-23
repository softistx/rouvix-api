import type { AccountsService, IdentityDirectory } from "../accounts";

// What the chat asks of janus: the display name of a side (never the phone),
// its finder badge, and its trust score. Ports, passed explicitly to the
// services, so a spec gives its own.
export interface Directory {
  // The display name Clavix holds, or null when none (or unreachable).
  profile(
    accountId: string,
  ): Promise<{ displayName: string | null; finderBadge: boolean } | null>;
  setFinderBadge(accountId: string, badge: boolean): Promise<void>;
}

// The trust score reads of the chat (the moderation module owns the score
// and its rules): a low score is held to the stricter limits.
export interface TrustScores {
  isLow(accountId: string): Promise<boolean>;
}

export const janusDirectory = (
  accounts: Pick<AccountsService, "find" | "setFinderBadge">,
  identity: Pick<IdentityDirectory, "of">,
): Directory => ({
  async profile(accountId) {
    const account = await accounts.find(accountId);
    if (account === null) return null;
    // The name is Clavix's, read live (cached 5 minutes), never stored.
    const { name } = await identity.of(accountId);
    return { displayName: name, finderBadge: account.finderBadge };
  },
  setFinderBadge: (accountId, badge) =>
    accounts.setFinderBadge(accountId, badge),
});
