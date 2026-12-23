import { beforeEach, describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { freshMigrationDb } from "~/migrations";
import {
  accountsOldNames,
  id,
} from "./2026-12-23-accounts-old-names.migration";

const list = [accountsOldNames];
const at = new Date("2026-12-03T00:00:00Z");
const kept = {
  _id: "old",
  email: "ada@example.com",
  locale: "fr",
  contactPhone: "+237600000001",
  updatedAt: at,
};
const old = {
  ...kept,
  name: "Ada Lovelace",
  givenName: "Ada",
  familyName: null,
  pictureUrl: "https://example.com/ada.png",
};
let db: Db;
const rows = () =>
  db.collection("accounts").find({}).sort({ _id: 1 }).toArray();

beforeEach(async () => {
  db = await freshMigrationDb(["accounts"]);
});

describe(id, () => {
  test("up erases the four old fields and nothing else", async () => {
    const recent = { ...kept, _id: "recent" };
    const partial = { ...kept, _id: "partial", pictureUrl: "x" };
    await db.collection("accounts").insertMany([old, partial, recent] as never);
    await migrate(db, list);
    expect(await rows()).toEqual([
      kept,
      { ...kept, _id: "partial" },
      recent,
    ] as never);
  });

  test("down brings nothing back, and up runs again", async () => {
    await db.collection("accounts").insertOne({ ...old } as never);
    await migrate(db, list);
    await rollback(db, list, {});
    expect(await rows()).toEqual([kept] as never);
    await migrate(db, list);
    expect(await rows()).toEqual([kept] as never);
  });
});
