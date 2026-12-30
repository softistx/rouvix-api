import { defineMigration } from "@softistx/mongo/migrations";
import { searchWords } from "@softistx/mongo/search";
import type { AnyBulkWriteOperation } from "mongodb";
import { inSession } from "./kit";

export const id = "2026-12-30-listings-search-letters";

// The letters `searchWords` folds to their base letter since @softistx/mongo 0.37.
// A string: Bun writes a RegExp's letters as \u escapes, which MongoDB refuses.
const LETTERS = "[đĐðÐøØłŁħĦŧŦıƀɃȼȻǥǤŀĿŉſƶƵ]";

// Recomputes the `searchWords` of the listings whose `searchText` holds one of
// those letters: a typed one is now folded and no longer meets the old word. A
// second run writes the same words. The words are derived, so `down` leaves them.
export const listingsSearchLetters = defineMigration({
  id,
  async up({ db, session }) {
    const ctx = { db, session, migration: id };
    const listings = db.collection("listings");
    const todo = listings.find(
      { searchText: { $regex: LETTERS } },
      { ...inSession(ctx), batchSize: 200, projection: { searchText: 1 } },
    );
    let batch: AnyBulkWriteOperation[] = [];
    const flush = async () => {
      if (batch.length === 0) return;
      await listings.bulkWrite(batch, inSession(ctx));
      batch = [];
    };
    for await (const { _id, searchText } of todo) {
      batch.push({
        updateOne: {
          // Not a listing edited meanwhile: its own write folded the new text.
          filter: { _id, searchText },
          update: { $set: { searchWords: searchWords(String(searchText)) } },
        },
      });
      if (batch.length === 200) await flush();
    }
    await flush();
  },
  async down() {},
});
