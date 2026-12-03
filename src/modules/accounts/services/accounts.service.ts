import { PLATFORM, type Viewer } from "@/auth/access";
import type { Auth } from "@/auth/auth";
import { unknownCountry } from "../accounts.errors";
import { countryOf, type GlobalRole, rolesOf } from "../accounts.utils";

// The accounts: the app's profiles keyed by the Clavix `sub`, with the
// platform's roles over them. An account is made by the first request of a
// token (src/config/clavix.ts) or by `bun run admin:create`; nothing in this
// service signs anybody in.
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

  // The moderation suspension, on the account's row (`suspendedAt`): what every
  // guard of the API reads. `null` lifts it. Written by the moderation module
  // once its own record (`suspensions`) has won.
  async setSuspended(id: string, at: Date | null) {
    await this.auth.accounts.update(id, { suspendedAt: at });
  }

  // The account of Clavix user `sub` (made by `bun run admin:create` from the
  // machine client's `ensureUserByEmail`), its profile row made if nobody
  // holds it, and named the platform's admin. `phone` is the optional contact
  // number. Idempotent: a second run finds the row and the relation as they are.
  async ensurePlatformAdmin(options: {
    sub: string;
    email: string;
    name: string;
    phone?: string | undefined;
    countryCode?: string | undefined;
  }) {
    const countryCode =
      options.countryCode ??
      (options.phone === undefined ? "CM" : countryOf(options.phone));
    if (countryCode === null) throw unknownCountry(options.phone);
    const existing = await this.auth.accounts.find(options.sub);
    const created = existing === null;
    await this.auth.accounts.upsertFromClaims(options.sub, {
      email: options.email,
      name: options.name,
    });
    const account = await this.auth.accounts.update(options.sub, {
      ...(created && { countryCode }),
      ...(created &&
        options.phone !== undefined && { contactPhone: options.phone }),
    });
    if (account === null) throw new Error("the account was not stored");
    await this.auth.permissions.grant(PLATFORM, "admins", {
      type: account.type,
      id: account.id,
    });
    return { account, created };
  }
}
