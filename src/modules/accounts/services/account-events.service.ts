import { PLATFORM } from "@/auth/access";
import type { Auth } from "@/auth/auth";
import { profilePatchOf } from "../accounts.utils";

// What Clavix's user webhooks mean for the app (`user.disabled`,
// `user.enabled`, `user.deleted`): the identity is Clavix's, the profile and
// the platform roles are the app's. An unknown `sub` is skipped by the receiver
// before these run.
export class AccountEventsService {
  constructor(private readonly auth: Pick<Auth, "accounts" | "permissions">) {}

  // The account Clavix disabled passes no guard (`accounts.errors.suspended`),
  // beside any suspension of moderation, which this never touches.
  async disable(sub: string, at: Date) {
    await this.auth.accounts.update(sub, { disabledAt: at });
  }

  // Clavix enabled the user again: only the disabling it set is lifted.
  async enable(sub: string) {
    await this.auth.accounts.update(sub, { disabledAt: null });
  }

  // `user.profileUpdated`, `user.avatarChanged`, `user.avatarRemoved`: the
  // events carry identifiers only, so the caller re-reads the user at Clavix
  // and gives the profile here; the account follows it (an avatar removed
  // arrives as `picture: null`). `null`: Clavix no longer knows the user
  // (`user.deleted` handles it).
  async refreshProfile(
    sub: string,
    profile: Parameters<typeof profilePatchOf>[1] | null,
  ) {
    if (profile === null) return;
    const account = await this.auth.accounts.find(sub);
    if (account === null) return;
    const patch = profilePatchOf(account, profile);
    if (Object.keys(patch).length > 0) {
      await this.auth.accounts.update(account, patch);
    }
  }

  // The account is deleted at Clavix: the sub is tombstoned (a token still
  // valid is refused), the profile row goes, and the platform and organisation
  // roles with it. What other modules keep about the person (listings, claims,
  // member rows) stays under their own retention.
  async erase(sub: string, at = new Date()) {
    const holder = { type: "user", id: sub } as const;
    await this.auth.accounts.tombstone(sub, at);
    const revokes = [
      this.auth.permissions.revoke(PLATFORM, "admins", holder),
      this.auth.permissions.revoke(PLATFORM, "moderators", holder),
    ];
    for (const id of await this.organisationsOf(holder)) {
      const organisation = { type: "organisation", id } as const;
      revokes.push(
        this.auth.permissions.revoke(organisation, "admins", holder),
        this.auth.permissions.revoke(organisation, "agents", holder),
      );
    }
    await Promise.all(revokes);
    await this.auth.accounts.delete(sub);
  }

  // The organisations the person administers or works for, all pages.
  private async organisationsOf(holder: { type: "user"; id: string }) {
    const ids: string[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page: { items: readonly string[]; nextCursor: string | null } =
        await this.auth.permissions.list(holder, "work", "organisation", {
          limit: 100,
          ...(cursor !== undefined && { after: cursor }),
        });
      ids.push(...page.items);
      if (page.nextCursor === null) return ids;
      cursor = page.nextCursor;
    }
  }
}
