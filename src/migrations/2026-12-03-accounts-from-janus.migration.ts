import { defineMigration } from "@softistx/mongo/migrations";
import { deleteCreatedDocuments, inSession } from "./kit";

export const id = "2026-12-03-accounts-from-janus";

// Identity moves to Clavix (the access token's `sub` is the janus user id the
// import kept), and the profile rouvix holds beyond it moves from janus's
// `users` documents (`fields`) to the app's own `accounts` collection, under
// the same `_id`. Written with `$setOnInsert`, so a second run, or a row the
// first request of a token already made, changes nothing; `users` (and its
// sessions, tokens and password hashes) stays as it was: the data only grows.
// `down` deletes every row whose id is a janus user's, so a rollback also
// loses the profiles made or edited since the cut-over. A deactivated janus
// user becomes `disabledAt`; the janus `phone` is the `provenPhone`; a
// `suspendedAt` kept as an ISO string becomes a date.
type Fields = {
  email?: string;
  phone?: string;
  contactPhone?: string | null;
  name?: string | null;
  locale?: string;
  countryCode?: string | null;
  trustScore?: number;
  finderBadge?: boolean;
  suspendedAt?: string | null;
};
type User = {
  _id: string;
  type: string;
  active: boolean;
  fields: Fields;
  emailVerifiedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

// A date only when the value parses to one.
const when = (value: string | null | undefined) => {
  const date = value ? new Date(value) : null;
  return date !== null && !Number.isNaN(date.getTime()) ? date : null;
};

// The name as `upsertFromClaims` stores it: trimmed, null when empty, 120 at most.
const nameOf = (value: unknown) =>
  typeof value === "string" ? value.trim().slice(0, 120) || null : null;

export const accountsFromJanus = defineMigration({
  id,
  async up({ db, session }) {
    const ctx = { db, session, migration: id };
    const users = await db
      .collection<User>("users")
      .find({ type: "user" }, inSession(ctx))
      .toArray();
    if (users.length === 0) return;
    await db.collection("accounts").bulkWrite(
      users
        .filter((user) => typeof user.fields.email === "string")
        .map((user) => ({
          updateOne: {
            filter: { _id: user._id } as never,
            update: {
              $setOnInsert: {
                email: (user.fields.email as string).trim().toLowerCase(),
                name: nameOf(user.fields.name),
                locale: user.fields.locale === "en" ? "en" : "fr",
                countryCode: user.fields.countryCode ?? null,
                contactPhone: user.fields.contactPhone ?? null,
                provenPhone: user.fields.phone ?? null,
                trustScore: user.fields.trustScore ?? 50,
                finderBadge: user.fields.finderBadge ?? false,
                suspendedAt: when(user.fields.suspendedAt),
                emailVerified: user.emailVerifiedAt != null,
                disabledAt: user.active ? null : user.updatedAt,
                createdAt: user.createdAt,
                updatedAt: user.updatedAt,
              },
            },
            upsert: true,
          },
        })),
      inSession(ctx),
    );
  },
  async down({ db, session }) {
    const ctx = { db, session, migration: id };
    const users = await db
      .collection<{ _id: string }>("users")
      .find({ type: "user" }, inSession(ctx))
      .toArray();
    await deleteCreatedDocuments(
      ctx,
      "accounts",
      users.map((user) => user._id),
    );
  },
});
