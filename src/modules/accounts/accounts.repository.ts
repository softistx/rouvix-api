import type { AppMongo } from "@/config/db";
import { normalizePhone } from "@/shared/phone";

// A person as the API reads them: the app's profile row, keyed by the Clavix
// `sub`. The identity itself (credentials, sessions) is Clavix's.
export interface AccountUser {
  id: string;
  type: "user";
  email: string;
  locale: "fr" | "en";
  countryCode: string | null;
  contactPhone: string | null;
  provenPhone: string | null;
  trustScore: number;
  finderBadge: boolean;
  suspendedAt: Date | null;
  disabledAt: Date | null;
  // What the last token proved (`email_verified`), kept for the background
  // work that has no token (a notice's e-mail copy).
  emailVerified: boolean;
  createdAt: Date;
}

export type AccountPatch = Partial<
  Pick<
    AccountUser,
    | "email"
    | "locale"
    | "countryCode"
    | "contactPhone"
    | "provenPhone"
    | "trustScore"
    | "finderBadge"
    | "suspendedAt"
    | "disabledAt"
    | "emailVerified"
  >
>;

// What a first request creates a row from: the token's claims.
export interface AccountSeed {
  email: string;
  locale?: "fr" | "en" | undefined;
}

type Row = Awaited<ReturnType<AppMongo["db"]["accounts"]["findById"]>>;

const userOf = (row: NonNullable<Row>): AccountUser => ({
  id: row._id,
  type: "user",
  email: row.email,
  locale: row.locale,
  countryCode: row.countryCode,
  contactPhone: row.contactPhone,
  provenPhone: row.provenPhone,
  trustScore: row.trustScore,
  finderBadge: row.finderBadge,
  suspendedAt: row.suspendedAt,
  disabledAt: row.disabledAt,
  emailVerified: row.emailVerified,
  createdAt: row.createdAt,
});

// The `accounts` collection, the one place that reads and writes it. A row is
// made by `upsertFromClaims` (the first request of a `sub`), by the dated
// migration, or by `bun run admin:create`.
export class AccountsRepository {
  constructor(
    private readonly db: Pick<AppMongo["db"], "accounts" | "erasedSubs">,
  ) {}

  async find(id: string): Promise<AccountUser | null> {
    const row = await this.db.accounts.findById(id);
    return row === undefined ? null : userOf(row);
  }

  // The rows of `ids` whose `sub` was not erased, in no order, in two reads.
  async findLive(ids: readonly string[]): Promise<AccountUser[]> {
    const [rows, tombstones] = await Promise.all([
      this.db.accounts.findMany({ filter: { _id: { $in: [...ids] } } }),
      this.db.erasedSubs.findMany({ filter: { _id: { $in: [...ids] } } }),
    ]);
    const erased = new Set(tombstones.map((one) => one._id));
    return rows.filter((row) => !erased.has(row._id)).map(userOf);
  }

  // One page of the accounts whose phone is `term` as a whole number, newest first; every account when
  // `term` is null. A phone is matched whole, never by a part of its digits.
  // Erasing deletes the row, and the page still drops a `sub` that has a
  // tombstone, whatever a row may hold.
  async search(options: {
    term: string | null;
    first: number;
    after: string | null;
  }) {
    const phone = options.term === null ? null : normalizePhone(options.term);
    // A name is Clavix's, not searched here: a term that is no phone number
    // finds nobody.
    const filter =
      options.term === null
        ? {}
        : phone === null
          ? { _id: { $in: [] as never[] } }
          : { $or: [{ contactPhone: phone }, { provenPhone: phone }] };
    const [page, total] = await Promise.all([
      this.db.accounts.paginateByCursor({
        filter,
        limit: options.first,
        after: options.after,
        orderBy: "createdAt",
        direction: "desc",
      }),
      this.db.accounts.count(filter),
    ]);
    const erased = new Set(
      (await this.db.erasedSubs.raw.distinct("_id", {
        _id: { $in: page.items.map((row) => row._id) as never },
      })) as string[],
    );
    const items = page.items.filter((row) => !erased.has(row._id));
    return { page: { ...page, items: items.map(userOf) }, total };
  }

  async findByEmail(email: string): Promise<AccountUser | null> {
    const row = await this.db.accounts.findFirst({
      email: email.trim().toLowerCase(),
    });
    return row === undefined ? null : userOf(row);
  }

  count(): Promise<number> {
    return this.db.accounts.raw.countDocuments({});
  }

  // Writes `patch` on the account and answers it as written. An unknown id
  // answers `null`: the account was erased (`user.deleted`).
  async update(
    target: string | { id: string },
    patch: AccountPatch,
  ): Promise<AccountUser | null> {
    const id = typeof target === "string" ? target : target.id;
    await this.db.accounts.raw.updateOne(
      { _id: id as never },
      { $set: { ...patch, updatedAt: new Date() } },
    );
    return this.find(id);
  }

  // The row of `id`, made from the token's claims when nobody holds it: the
  // defaults of a new account (French, Cameroon, trust 50). An existing row
  // is returned as it is: the profile is the app's, the token never rewrites it.
  async upsertFromClaims(id: string, seed: AccountSeed): Promise<AccountUser> {
    const now = new Date();
    await this.db.accounts.raw.updateOne(
      { _id: id as never },
      {
        $setOnInsert: {
          email: seed.email.trim().toLowerCase(),
          locale: seed.locale ?? "fr",
          countryCode: null,
          contactPhone: null,
          provenPhone: null,
          trustScore: 50,
          finderBadge: false,
          suspendedAt: null,
          disabledAt: null,
          emailVerified: false,
          createdAt: now,
          updatedAt: now,
        },
      },
      { upsert: true },
    );
    const found = await this.find(id);
    if (found === null) throw new Error("the account was not stored");
    return found;
  }

  // Erases the row (`user.deleted`, and a spec's clean-up): true when it held one.
  async delete(id: string): Promise<boolean> {
    const { deletedCount } = await this.db.accounts.raw.deleteOne({
      _id: id as never,
    });
    return deletedCount > 0;
  }

  // `user.deleted`: remember the sub, so a token still valid never makes the
  // row again.
  async tombstone(id: string, at: Date): Promise<void> {
    await this.db.erasedSubs.raw.updateOne(
      { _id: id as never },
      { $setOnInsert: { erasedAt: at, createdAt: at, updatedAt: at } },
      { upsert: true },
    );
  }

  async isErased(id: string): Promise<boolean> {
    return (await this.db.erasedSubs.findById(id)) !== undefined;
  }
}
