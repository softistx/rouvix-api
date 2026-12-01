import { defineMigration } from "@softistx/mongo/migrations";
import { inSession } from "./kit";

export const id = "2026-12-02-listings-id-hashes";

// Gives the listings written before the saved alerts the two hashes of an ID
// document's holder and number ending (null: nothing hashed yet). Adds fields
// only; `down` unsets them. A second run changes nothing.
export const listingsIdHashes = defineMigration({
  id,
  async up({ db, session }) {
    const options = {
      ...inSession({ db, session, migration: id }),
      bypassDocumentValidation: true,
    };
    await db
      .collection("listings")
      .updateMany(
        { idHolderHash: { $exists: false } },
        { $set: { idHolderHash: null, idLast4Hash: null } },
        options,
      );
  },
  async down({ db, session }) {
    await db.collection("listings").updateMany(
      {},
      { $unset: { idHolderHash: "", idLast4Hash: "" } },
      {
        ...inSession({ db, session, migration: id }),
        bypassDocumentValidation: true,
      },
    );
  },
});
