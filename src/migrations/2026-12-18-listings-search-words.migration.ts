import { defineMigration } from "@softistx/mongo/migrations";
import { searchWords } from "@softistx/mongo/search";
import type { AnyBulkWriteOperation } from "mongodb";
import { inSession } from "./kit";

export const id = "2026-12-18-listings-search-words";

// Gives the listings written before the search inside words the `searchWords`
// they are matched by, folded from their stored `searchText`. Adds a field
// only (`searchText` and its text index stay); `down` unsets it. A second run
// changes nothing (it touches a listing without it).
export const listingsSearchWords = defineMigration({
  id,
  async up({ db, session }) {
    const ctx = { db, session, migration: id };
    const listings = db.collection("listings");
    const todo = listings.find(
      { searchWords: { $exists: false } },
      { ...inSession(ctx), batchSize: 200, projection: { searchText: 1 } },
    );
    let batch: AnyBulkWriteOperation[] = [];
    const flush = async () => {
      if (batch.length > 0) {
        await listings.bulkWrite(batch, inSession(ctx));
        batch = [];
      }
    };
    for await (const doc of todo) {
      batch.push({
        updateOne: {
          filter: { _id: doc._id },
          update: {
            $set: {
              searchWords: searchWords(
                typeof doc["searchText"] === "string" ? doc["searchText"] : "",
              ),
            },
          },
        },
      });
      if (batch.length === 200) await flush();
    }
    await flush();
  },
  async down({ db, session }) {
    await db
      .collection("listings")
      .updateMany(
        {},
        { $unset: { searchWords: "" } },
        session === undefined ? {} : { session },
      );
  },
});
