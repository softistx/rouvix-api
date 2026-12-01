import { beforeEach, describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { freshMigrationDb, type RawDoc } from "~/migrations";
import {
  chatHandoverErrors,
  id,
} from "./2026-12-04-chat-handover-errors.migration";

const list = [chatHandoverErrors];
const created = [
  "conversations.errors.not-participant",
  "conversations.errors.blocked-content",
  "conversations.errors.blocked",
  "handovers.errors.code-invalid",
  "handovers.errors.code-attempts",
  "handovers.errors.not-agreed",
  "handovers.errors.not-proposed",
  "handovers.errors.already-agreed",
  "handovers.errors.not-finder",
  "handovers.errors.not-claimant",
  "handovers.errors.not-confirmed",
  "handovers.errors.review-closed",
  "handovers.errors.already-reviewed",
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
