import { beforeEach, describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import { type Db, ObjectId } from "mongodb";
import { freshMigrationDb } from "~/migrations";
import {
  id,
  listingsSearchWords,
} from "./2026-12-18-listings-search-words.migration";

const list = [listingsSearchWords];
let db: Db;

beforeEach(async () => {
  db = await freshMigrationDb(["listings"]);
});

describe(id, () => {
  test("up folds the stored searchText into searchWords, once", async () => {
    const old = { _id: new ObjectId(), searchText: "Éloïse Martin sac-rouge" };
    const done = {
      _id: new ObjectId(),
      searchText: "x",
      searchWords: ["kept"],
    };
    await db.collection("listings").insertMany([old, done] as never);
    await migrate(db, list);
    const row = await db.collection("listings").findOne({ _id: old._id });
    expect(row?.["searchWords"]).toEqual(
      expect.arrayContaining(["eloise", "martin", "sac", "rouge"]),
    );
    expect(row?.["searchText"]).toBe("Éloïse Martin sac-rouge");
    expect(
      (await db.collection("listings").findOne({ _id: done._id }))?.[
        "searchWords"
      ],
    ).toEqual(["kept"]);
  });

  test("down unsets only searchWords, and up runs again", async () => {
    await db
      .collection("listings")
      .insertOne({ _id: new ObjectId(), searchText: "Sac" } as never);
    await migrate(db, list);
    await rollback(db, list, {});
    const row = await db.collection("listings").findOne({});
    expect(row).not.toHaveProperty("searchWords");
    expect(row).toHaveProperty("searchText");
    await migrate(db, list);
    expect(await db.collection("listings").findOne({})).toHaveProperty(
      "searchWords",
    );
  });
});
