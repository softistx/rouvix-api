import { beforeEach, describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { freshMigrationDb, type RawDoc } from "~/migrations";
import { id, moderationErrors } from "./2026-12-06-moderation-errors.migration";

const list = [moderationErrors];
const created = [
  "moderation.errors.target-not-found",
  "moderation.errors.own-target",
  "moderation.errors.report-not-found",
  "moderation.errors.report-not-open",
  "moderation.errors.account-not-found",
  "moderation.errors.already-suspended",
  "moderation.errors.not-suspended",
  "moderation.errors.staff-account",
  "moderation.errors.own-report",
  "moderation.errors.own-account",
  "organisations.errors.verification-not-requested",
  "organisations.errors.verification-not-verified",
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
