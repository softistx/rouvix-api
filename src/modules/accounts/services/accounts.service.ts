import { PLATFORM, type Viewer } from "@/auth/access";
import type { Auth } from "@/auth/auth";
import { unknownCountry } from "../accounts.errors";
import { findOrCreateByEmail } from "../accounts.janus";
import { countryOf, type GlobalRole, rolesOf } from "../accounts.utils";

// The accounts: janus's users, with the platform's roles over them. An
// account is made by the sign-in (`SignInService`) or by `bun run
// admin:create`; nothing in this service signs anybody in.
export class AccountsService {
  constructor(private readonly auth: Pick<Auth, "accounts" | "permissions">) {}

  // The roles `viewer` holds over the platform.
  async roles(viewer: Viewer): Promise<GlobalRole[]> {
    const subject = { type: viewer.type, id: viewer.id } as const;
    const [moderator, platformAdmin] = await Promise.all([
      this.auth.permissions.can(subject, "moderate", PLATFORM),
      this.auth.permissions.can(subject, "manage", PLATFORM),
    ]);
    return rolesOf({ moderator, platformAdmin });
  }

  find(id: string) {
    return this.auth.accounts.find(id);
  }

  // The suspension mirrored on janus's account (`suspendedAt`): what every
  // guard of the API reads. `null` lifts it. Written by the moderation
  // module once its own record (`suspensions`) has won.
  async setSuspended(id: string, at: Date | null) {
    const account = await this.auth.accounts.find(id);
    if (account === null) return;
    await this.auth.accounts.update(account, {
      suspendedAt: at?.toISOString() ?? null,
    });
  }

  // The account holding `email`, made if nobody does, and named the
  // platform's admin: the bootstrap of `bun run admin:create`. It has no
  // password yet: its holder asks a reset link (`requestPasswordReset`), which
  // also proves the address. `phone` is the optional contact number. Idempotent:
  // a second run finds the account and the relation as they are.
  async ensurePlatformAdmin(options: {
    email: string;
    name: string;
    phone?: string | undefined;
    countryCode?: string | undefined;
  }) {
    const countryCode =
      options.countryCode ??
      (options.phone === undefined ? "CM" : countryOf(options.phone));
    if (countryCode === null) throw unknownCountry(options.phone);
    const found = await findOrCreateByEmail(this.auth.accounts, {
      email: options.email,
      name: options.name,
      locale: "fr",
      countryCode,
      trustScore: 50,
      finderBadge: false,
      suspendedAt: null,
      contactPhone: options.phone ?? null,
    });
    // Somebody holds the address but is inactive: janus gives no account (the
    // app never deactivates one: it suspends).
    if (found === null)
      throw new Error("the account of this address is inactive");
    const { account, created } = found;
    await this.auth.permissions.grant(PLATFORM, "admins", {
      type: account.type,
      id: account.id,
    });
    return { account, created };
  }
}
