import { beforeEach, describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { freshMigrationDb } from "~/migrations";
import {
  id,
  listingsIdHashes,
} from "./2026-12-02-listings-id-hashes.migration";

const list = [listingsIdHashes];
let db: Db;

beforeEach(async () => {
  db = await freshMigrationDb(["listings"]);
});

describe(id, () => {
  test("up gives an old listing the two hashes, null, and leaves a hashed one", async () => {
    await db
      .collection("listings")
      .insertMany([
        { name: "old" },
        { name: "hashed", idHolderHash: "a".repeat(64), idLast4Hash: null },
      ] as never);
    await migrate(db, list);
    expect(
      await db.collection("listings").findOne({ name: "old" }),
    ).toMatchObject({ idHolderHash: null, idLast4Hash: null });
    expect(
      await db.collection("listings").findOne({ name: "hashed" }),
    ).toMatchObject({ idHolderHash: "a".repeat(64) });
  });

  test("down unsets them, and up runs again", async () => {
    await db.collection("listings").insertOne({ name: "old" } as never);
    await migrate(db, list);
    await rollback(db, list, {});
    expect(await db.collection("listings").findOne({})).not.toHaveProperty(
      "idHolderHash",
    );
    await migrate(db, list);
    expect(await db.collection("listings").findOne({})).toHaveProperty(
      "idLast4Hash",
      null,
    );
  });
});
