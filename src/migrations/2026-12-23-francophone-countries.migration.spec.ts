import { beforeEach, describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { countryRegistry } from "@/modules/config";
import { countries } from "@/modules/config/models/countries.model";
import { freshMigrationDb } from "~/migrations";
import seeds from "./2026-12-23-francophone-countries/countries.json";
import {
  francophoneCountries,
  id,
} from "./2026-12-23-francophone-countries.migration";

const list = [francophoneCountries];
const COUNT = 17;
let db: Db;

beforeEach(async () => {
  db = await freshMigrationDb(["countries"]);
});

describe(id, () => {
  test("up seeds every candidate closed, with no ID number pattern", async () => {
    await migrate(db, list);
    const rows = await db.collection("countries").find().toArray();
    expect(rows).toHaveLength(COUNT);
    for (const row of rows) {
      expect(row["active"]).toBe(false);
      expect(row["idNumberPatterns"]).toEqual([]);
      expect(row["createdAt"]).toBeInstanceOf(Date);
    }
  });

  test("each row fits the model, and no dial code is shared", () => {
    for (const seed of seeds) {
      expect(countries.schema.safeParse(seed).success).toBe(true);
      expect(new RegExp(seed.phonePattern).source).toContain(
        seed.dialCode.slice(1),
      );
    }
    const open = countryRegistry(
      seeds.map((s) => ({ ...s, code: s._id, active: true })),
    );
    for (const seed of seeds)
      expect(open.ofPhone(`${seed.dialCode}00000000`)).toBe(seed._id);
  });

  test("up never touches a country that exists, and a second run adds nothing", async () => {
    await db
      .collection("countries")
      .insertOne({ _id: "SN" as never, active: true });
    await migrate(db, list);
    await migrate(db, list);
    expect(
      await db.collection("countries").findOne({ _id: "SN" as never }),
    ).toEqual({ _id: "SN", active: true } as never);
    expect(await db.collection("countries").countDocuments()).toBe(COUNT);
  });

  test("down deletes the seeded ids only, and up runs again", async () => {
    await migrate(db, list);
    await db.collection("countries").insertOne({ _id: "CM" as never });
    await rollback(db, list, {});
    expect(await db.collection("countries").countDocuments()).toBe(1);
    await migrate(db, list);
    expect(await db.collection("countries").countDocuments()).toBe(COUNT + 1);
  });
});
