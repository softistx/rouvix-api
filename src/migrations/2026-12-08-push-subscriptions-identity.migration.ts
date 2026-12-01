import { defineMigration } from "@softistx/mongo/migrations";
import { inSession } from "./kit";

export const id = "2026-12-08-push-subscriptions-identity";

// Push subscriptions are keyed by the OpenID pair (`iss`, `sub`), not by an
// account id. Every row made before it gets `iss` = the janus issuer constant
// and `sub` = its `accountId`, and `keyId: null` (no key id existed then). The
// data only grows: `accountId` stays on the row, unread, and a second run
// changes nothing (only rows with no `iss` are touched). `down` takes the three
// new fields away from the rows this migration filled, nothing else.
//
// The issuer is written as a literal, not imported: a migration imports nothing
// from `src/` and its value never changes (src/auth/identity.ts `JANUS_ISSUER`).
const JANUS_ISSUER = "janus:rouvix";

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
      ],
      inSession(ctx),
    );
  },
  async down({ db, session }) {
    const ctx = { db, session, migration: id };
    await db.collection("pushSubscriptions").updateMany(
      {
        iss: JANUS_ISSUER,
        accountId: { $exists: true },
        $expr: { $eq: ["$sub", "$accountId"] },
      },
      { $unset: { iss: "", sub: "", keyId: "" } },
      inSession(ctx),
    );
  },
});
