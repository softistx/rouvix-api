import { defineMigration } from "@softistx/mongo/migrations";
import { inSession } from "./kit";

export const id = "2026-12-08-push-subscriptions-identity";

// Push subscriptions are keyed by the OpenID pair (`iss`, `sub`), not by an
// account id. Every row made before it gets `iss` = the janus issuer constant
// and `sub` = its `accountId`, and `keyId: null` (no key id existed then). The
// data only grows: `accountId` is unset (`down` rebuilds it from `sub`), and a second run
// changes nothing (only rows with no `iss` are touched). `down` reverses it
// for every janus row: `accountId` takes `sub` back (the current owner), the three
// new fields go.
// (`push_account`, the index the model dropped, is not created here: an index cannot be
// built inside the migration's transaction, and the previous release's db:sync declares it.)
//
// The issuer is written as a literal, not imported: a migration imports nothing
// from `src/` and its value never changes (src/auth/identity.ts `JANUS_ISSUER`).
const JANUS_ISSUER = "janus:rouvix";

// db:sync runs before db:migrate, so the collection's strict validator (iss, sub and
// keyId required, no other field) is already live: both steps bypass it, as the
// uploads-kind and listings-id-hashes migrations do.
export const pushSubscriptionsIdentity = defineMigration({
  id,
  async up({ db, session }) {
    const ctx = { db, session, migration: id };
    await db.collection("pushSubscriptions").updateMany(
      { iss: { $exists: false } },
      [
        {
          $set: {
            iss: JANUS_ISSUER,
            sub: "$accountId",
            keyId: null,
          },
        },
        { $unset: ["accountId"] },
      ],
      { ...inSession(ctx), bypassDocumentValidation: true },
    );
  },
  async down({ db, session }) {
    const ctx = { db, session, migration: id };
    const rows = db.collection("pushSubscriptions");
    // `sub` is the owner now (a browser that moved to another account keeps
    // its first `accountId`, a row made after `up` has none): put it back.
    await rows.updateMany(
      { iss: JANUS_ISSUER },
      [{ $set: { accountId: "$sub" } }, { $unset: ["iss", "sub", "keyId"] }],
      { ...inSession(ctx), bypassDocumentValidation: true },
    );
  },
});
