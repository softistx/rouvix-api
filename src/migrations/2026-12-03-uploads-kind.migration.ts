import { defineMigration } from "@softistx/mongo/migrations";
import { inSession } from "./kit";

export const id = "2026-12-03-uploads-kind";

// Gives the uploads recorded before the claims' selfies their `kind`: they
// were all listing photos (the only kind that was recorded). Adds a field
// only; `down` unsets it. A second run changes nothing (it touches the rows
// that lack it).
export const uploadsKind = defineMigration({
  id,
  async up({ db, session }) {
    const ctx = { db, session, migration: id };
    await db
      .collection("listingUploads")
      .updateMany(
        { kind: { $exists: false } },
        { $set: { kind: "listing-photos" } },
        { ...inSession(ctx), bypassDocumentValidation: true },
      );
  },
  async down({ db, session }) {
    const ctx = { db, session, migration: id };
    await db
      .collection("listingUploads")
      .updateMany(
        {},
        { $unset: { kind: "" } },
        { ...inSession(ctx), bypassDocumentValidation: true },
      );
  },
});
