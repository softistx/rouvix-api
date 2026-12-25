import { describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { freshMigrationDb, type RawDoc } from "~/migrations";
import { notifyErrors } from "./2026-12-23-notify-errors.migration";
import {
  id,
  notifyErrorsSpacing,
} from "./2026-12-25-notify-errors-spacing.migration";

const textsIn = async (db: Db) =>
  (
    await db
      .collection<RawDoc>("translations")
      .findOne({ _id: "notifications.errors.invalid-subscription" })
  )?.["texts"] as Record<string, string>;

describe(id, () => {
  test("corrects the French text alone, and its down puts it back", async () => {
    const db = await freshMigrationDb();
    await migrate(db, [notifyErrors]);
    const before = await textsIn(db);
    expect(before["fr"]).toContain("notifications : son");

    const list = [notifyErrors, notifyErrorsSpacing];
    await migrate(db, list);
    expect(await textsIn(db)).toEqual({
      en: before["en"] as string,
      fr: (before["fr"] as string).replace(" :", "\u202f:"),
    });

    await rollback(db, list, {});
    expect(await textsIn(db)).toEqual(before);
  });
});
