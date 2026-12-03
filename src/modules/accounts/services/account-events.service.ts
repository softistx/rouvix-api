import { PLATFORM } from "@/auth/access";
import type { Auth } from "@/auth/auth";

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

  // The account is deleted at Clavix: the profile row goes, and the platform
  // roles with it. What other modules keep about the person (listings, claims,
  // organisation memberships) stays under their own retention.
  async erase(sub: string) {
    const holder = { type: "user", id: sub } as const;
    await Promise.all([
      this.auth.permissions.revoke(PLATFORM, "admins", holder),
      this.auth.permissions.revoke(PLATFORM, "moderators", holder),
    ]);
    await this.auth.accounts.delete(sub);
  }
}
