import { beforeEach, describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import { type Db, ObjectId } from "mongodb";
import { freshMigrationDb } from "~/migrations";
import {
  id,
  listingsSearchLetters,
} from "./2026-12-30-listings-search-letters.migration";

const list = [listingsSearchLetters];
let db: Db;

beforeEach(async () => {
  db = await freshMigrationDb(["listings"]);
});

const add = async (searchText: string, searchWords: string[]) => {
  const _id = new ObjectId();
  await db
    .collection("listings")
    .insertOne({ _id, searchText, searchWords } as never);
  return async () =>
    (await db.collection("listings").findOne({ _id }))?.["searchWords"];
};

describe(id, () => {
  test("up folds the words again where a letter changed, and only there", async () => {
    const changed = await add("Sac Đức", ["sac", "đuc"]);
    const plain = await add("Étui", ["kept"]);
    await migrate(db, list);
    expect(await changed()).toEqual(expect.arrayContaining(["sac", "duc"]));
    expect(await changed()).not.toContain("đuc");
    expect(await plain()).toEqual(["kept"]);
  });

  test("down keeps the words, and up runs again", async () => {
    const words = await add("Łódź", ["łodz"]);
    await migrate(db, list);
    await rollback(db, list, {});
    expect(await words()).toContain("lodz");
    await migrate(db, list);
    expect(await words()).toContain("lodz");
  });
});
