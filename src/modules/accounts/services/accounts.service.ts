import { PLATFORM, type Viewer, viewerOf } from "@/auth/access";
import type { Auth } from "@/auth/auth";
import type { CountryDirectory } from "@/modules/config";
import { toConnection } from "@/shared/pagination";
import { unknownCountry } from "../accounts.errors";
import { type GlobalRole, rolesOf } from "../accounts.utils";

type PageRequest = { first: number; after: string | null | undefined };

// The accounts: the app's profiles keyed by the Clavix `sub`, with the
// platform's roles over them. An account is made by the first request of a
// token (src/config/clavix.ts) or by `bun run admin:create`; nothing in this
// service signs anybody in.
export class AccountsService {
  constructor(
    private readonly auth: Pick<Auth, "accounts" | "permissions">,
    private readonly countries: CountryDirectory,
  ) {}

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

  // The account of `id` as the API reads a person, or null when it names none
  // or its `sub` was erased.
  async lookup(id: string): Promise<Viewer | null> {
    const [user, erased] = await Promise.all([
      this.auth.accounts.find(id),
      this.auth.accounts.isErased(id),
    ]);
    return user === null || erased ? null : viewerOf(user, this.countries);
  }

  // `lookup` for many ids at once, each answer at its id's place.
  async lookupMany(ids: readonly string[]): Promise<(Viewer | null)[]> {
    const found = await this.auth.accounts.findLive(ids);
    const byId = new Map(
      found.map((user) => [user.id, viewerOf(user, this.countries)]),
    );
    return ids.map((id) => byId.get(id) ?? null);
  }

  // One page of the accounts matching `term` (a whole phone number), as a
  // connection. Who may read it is the caller's guard.
  async search(term: string | null, page: PageRequest) {
    const { page: found, total } = await this.auth.accounts.search({
      term,
      first: page.first,
      after: page.after ?? null,
    });
    return toConnection(
      page.after,
      {
        ...found,
        items: found.items.map((user) => viewerOf(user, this.countries)),
      },
      total,
    );
  }

  // The moderation suspension, on the account's row (`suspendedAt`): what every
  // guard of the API reads. `null` lifts it. Written by the moderation module
  // once its own record (`suspensions`) has won.
  async setSuspended(id: string, at: Date | null) {
    await this.auth.accounts.update(id, { suspendedAt: at });
  }

  // The finder badge, on the account's row. Decided by the reviews (the
  // handovers module); an unknown account or an unchanged badge writes nothing.
  async setFinderBadge(id: string, badge: boolean) {
    const account = await this.auth.accounts.find(id);
    if (account === null || account.finderBadge === badge) return;
    await this.auth.accounts.update(account, { finderBadge: badge });
  }

  // The account of Clavix user `sub` (made by `bun run admin:create` from the
  // machine client's `ensureUserByEmail`), its profile row made if nobody
  // holds it, and named the platform's admin. `phone` is the optional contact
  // number. Idempotent: a second run finds the row and the relation as they are.
  async ensurePlatformAdmin(options: {
    sub: string;
    email: string;
    phone?: string | undefined;
    countryCode?: string | undefined;
  }) {
    await this.countries.loaded();
    const countryCode =
      options.countryCode ??
      (options.phone === undefined
        ? this.countries.fallback
        : this.countries.ofPhone(options.phone));
    if (countryCode === null) throw unknownCountry(options.phone);
    const existing = await this.auth.accounts.find(options.sub);
    const created = existing === null;
    await this.auth.accounts.upsertFromClaims(options.sub, {
      email: options.email,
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
