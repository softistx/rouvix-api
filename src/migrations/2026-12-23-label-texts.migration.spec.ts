import { describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import { freshMigrationDb } from "~/migrations";
import { labelTexts } from "./2026-12-23-label-texts.migration";

const open = async () => {
  const db = await freshMigrationDb(["countries", "categories"]);
  await db.collection<{ _id: string }>("countries").insertOne({
    _id: "CM",
    names: { fr: "Cameroun", en: "Cameroon" },
  } as never);
  return db;
};

const countryIn = (db: Awaited<ReturnType<typeof open>>) =>
  db.collection<{ _id: string }>("countries").findOne({ _id: "CM" });

describe("label texts migration", () => {
  test("copies the pair as human texts and keeps it, once", async () => {
    const db = await open();
    await migrate(db, [labelTexts]);
    await migrate(db, [labelTexts]);
    expect(await countryIn(db)).toMatchObject({
      names: { fr: "Cameroun", en: "Cameroon" },
      texts: [
        {
          language: "FR",
          text: "Cameroun",
          origin: "HUMAN",
          needsReview: false,
        },
        {
          language: "EN",
          text: "Cameroon",
          origin: "HUMAN",
          needsReview: false,
        },
      ],
    });
  });

  test("its down unsets the list alone", async () => {
    const db = await open();
    await migrate(db, [labelTexts]);
    await rollback(db, [labelTexts], {});
    const country = await countryIn(db);
    expect(country).not.toHaveProperty("texts");
    expect(country).toHaveProperty("names");
  });
});
