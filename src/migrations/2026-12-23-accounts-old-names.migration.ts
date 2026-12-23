import { defineMigration } from "@softistx/mongo/migrations";
import { inSession } from "./kit";

export const id = "2026-12-23-accounts-old-names";

// The names and the photo URL `accounts` held before they were read live from
// Clavix: nothing reads them any more.
const OLD = { name: "", givenName: "", familyName: "", pictureUrl: "" };

// Erases them for good (owner's yes, 2026-12-23). Only those four fields go:
// the row, its other fields and `updatedAt` stay as they were. A second run
// changes nothing. `down` cannot bring the values back, so it does nothing:
// they are Clavix's, and only a backup of the database still holds the copies.
export const accountsOldNames = defineMigration({
  id,
  async up({ db, session }) {
    const ctx = { db, session, migration: id };
    await db.collection("accounts").updateMany(
      {
        $or: Object.keys(OLD).map((field) => ({ [field]: { $exists: true } })),
      },
      { $unset: OLD },
      { ...inSession(ctx), bypassDocumentValidation: true },
    );
  },
  async down() {},
});
