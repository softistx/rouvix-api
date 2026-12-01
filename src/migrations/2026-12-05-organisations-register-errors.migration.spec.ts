import { beforeEach, describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { freshMigrationDb, type RawDoc } from "~/migrations";
import {
  id,
  organisationsRegisterErrors,
} from "./2026-12-05-organisations-register-errors.migration";

const list = [organisationsRegisterErrors];
const created = [
  "organisations.errors.verification-pending",
  "organisations.errors.already-verified",
  "organisations.errors.not-verified",
  "organisations.errors.no-location",
  "register.errors.entry-not-found",
  "register.errors.invalid-status",
  "register.errors.stale-version",
  "register.errors.too-early",
  "register.errors.handover-not-found",
  "register.errors.publish-limit",
];
let db: Db;

beforeEach(async () => {
  db = await freshMigrationDb();
});

const row = (key: string) =>
  db.collection<RawDoc>("translations").findOne({ _id: key });

describe(id, () => {
  test("up writes each message in both languages", async () => {
    await migrate(db, list);
    for (const key of created) {
      const texts = (await row(key))?.["texts"] as Record<string, string>;
      expect(Object.keys(texts ?? {}).sort()).toEqual(["en", "fr"]);
    }
  });

  test("down deletes exactly the keys up created, and up runs again", async () => {
    await migrate(db, list);
    await db
      .collection<RawDoc>("translations")
      .insertOne({ _id: "other.errors.kept", texts: { fr: "x" } });
    await rollback(db, list, {});
    for (const key of created) expect(await row(key)).toBeNull();
    expect(await row("other.errors.kept")).not.toBeNull();
    await migrate(db, list);
    expect(await row(created[0] as string)).not.toBeNull();
  });
});
