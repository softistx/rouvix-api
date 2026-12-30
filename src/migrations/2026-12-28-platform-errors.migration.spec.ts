import { describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { codes as organisations } from "@/modules/organisations/organisations.errors";
import { codes as platform } from "@/modules/platform/platform.errors";
import { freshMigrationDb, type RawDoc } from "~/migrations";
import { id, platformErrors } from "./2026-12-28-platform-errors.migration";

const keysIn = async (db: Db) =>
  (await db.collection<RawDoc>("translations").find().toArray()).map(
    (row) => row._id,
  );

describe(id, () => {
  test("seeds every platform code and the two organisation ones, and its down removes them", async () => {
    const db = await freshMigrationDb();
    await migrate(db, [platformErrors]);
    const keys = await keysIn(db);
    const expected = [
      // `first-admin-joined` came later, with its own migration.
      ...platform.filter((code) => !code.endsWith("first-admin-joined")),
      ...organisations.filter((code) => /suspended$|quota/.test(code)),
    ];
    expect(keys.map(String).sort()).toEqual(expected.map(String).sort());

    await rollback(db, [platformErrors], {});
    expect(await keysIn(db)).toEqual([]);
  });
});
