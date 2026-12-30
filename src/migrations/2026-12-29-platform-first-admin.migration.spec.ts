import { describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { freshMigrationDb, type RawDoc } from "~/migrations";
import {
  id,
  platformFirstAdmin,
} from "./2026-12-29-platform-first-admin.migration";

const keysIn = async (db: Db) =>
  (await db.collection<RawDoc>("translations").find().toArray()).map(
    (row) => row._id,
  );

describe(id, () => {
  test("seeds the first administrator's refusal, and its down removes it", async () => {
    const db = await freshMigrationDb();
    await migrate(db, [platformFirstAdmin]);
    expect((await keysIn(db)).map(String)).toEqual([
      "platform.errors.first-admin-joined",
    ]);

    await rollback(db, [platformFirstAdmin], {});
    expect(await keysIn(db)).toEqual([]);
  });
});
