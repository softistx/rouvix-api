import type { Auth } from "@/auth/auth";

// What the chat asks of janus: the display name of a side (never the phone),
// its finder badge, and its trust score. Ports, passed explicitly to the
// services, so a spec gives its own.
export interface Directory {
  // The display name an account chose, or null when it never set one.
  profile(
    accountId: string,
  ): Promise<{ displayName: string | null; finderBadge: boolean } | null>;
  setFinderBadge(accountId: string, badge: boolean): Promise<void>;
}

// Temporary, until softistx/rouvix-api#12: the moderation module owns the
// trust score and its rules. Until then the score janus holds (default 50) is
// read as it stands; an account without one reads as normal.
export interface TrustScores {
  isLow(accountId: string): Promise<boolean>;
}

export const janusDirectory = (auth: Pick<Auth, "accounts">): Directory => ({
  async profile(accountId) {
    const account = await auth.accounts.find(accountId);
    return account === null
      ? null
      : { displayName: account.name, finderBadge: account.finderBadge };
  },
  async setFinderBadge(accountId, badge) {
    const account = await auth.accounts.find(accountId);
    if (account === null || account.finderBadge === badge) return;
    await auth.accounts.update(account, { finderBadge: badge });
  },
});

export const janusTrustScores = (
  auth: Pick<Auth, "accounts">,
  low: number,
): TrustScores => ({
  async isLow(accountId) {
    const account = await auth.accounts.find(accountId);
    return account !== null && account.trustScore < low;
  },
});
