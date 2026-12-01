import { beforeEach, describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { freshMigrationDb } from "~/migrations";
import { id, uploadsKind } from "./2026-12-03-uploads-kind.migration";

const list = [uploadsKind];
const OLD = "00000000-0000-4000-8000-000000000001";
const SELFIE = "00000000-0000-4000-8000-000000000002";
let db: Db;

beforeEach(async () => {
  db = await freshMigrationDb(["listingUploads"]);
});

describe(id, () => {
  test("up makes an old upload a listing photo and keeps a kind already set", async () => {
    await db.collection("listingUploads").insertMany([
      { _id: OLD, accountId: "a" },
      { _id: SELFIE, accountId: "a", kind: "claim-selfies" },
    ] as never);
    await migrate(db, list);
    const rows = db.collection("listingUploads");
    expect(await rows.findOne({ _id: OLD as never })).toMatchObject({
      kind: "listing-photos",
    });
    expect(await rows.findOne({ _id: SELFIE as never })).toMatchObject({
      kind: "claim-selfies",
    });
  });

  test("down unsets it, and up runs again", async () => {
    await db
      .collection("listingUploads")
      .insertOne({ _id: OLD, accountId: "a" } as never);
    await migrate(db, list);
    await rollback(db, list, {});
    expect(
      await db.collection("listingUploads").findOne({}),
    ).not.toHaveProperty("kind");
    await migrate(db, list);
    expect(await db.collection("listingUploads").findOne({})).toHaveProperty(
      "kind",
      "listing-photos",
    );
  });
});
