import { beforeEach, describe, expect, test } from "bun:test";
import { mongo } from "@/config/db";
import { SYSTEM_ACTOR } from "@/shared/actors";
import { clearDatabase, resetConfig } from "~/db";
import type { Translator } from "../config.translator";
import type { LabelText } from "../models";
import { LabelTranslationService } from "./label-translation.service";
import { TranslationUsageService } from "./translation-usage.service";

const now = () => new Date("2026-12-23T12:00:00Z");
const system = mongo.as(SYSTEM_ACTOR);
const job = { kind: "category", id: "PHONE", source: "FR" } as const;
const french: LabelText = {
  language: "FR",
  text: "Téléphone",
  origin: "HUMAN",
  needsReview: false,
};
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  await system.db.categories.update("PHONE", { texts: [french] });
});

const texts = async () =>
  (await mongo.db.categories.findById("PHONE"))?.texts ?? [];

function run(
  translate: Translator["translate"],
  monthlyCap = 1_000,
  input = job,
) {
  const translator = { estimate: () => 100, translate };
  return new LabelTranslationService(mongo, {
    translator,
    monthlyCap,
    now,
  }).run(input);
}
const spent = async () =>
  (await new TranslationUsageService(mongo).read(now(), 1_000)).used;

describe("LabelTranslationService", () => {
  test("writes the missing language as automatic and counts it", async () => {
    await run(async () => ({ text: "Phone", tokens: 40 }));
    expect((await texts())[1]).toMatchObject({
      language: "EN",
      text: "Phone",
      origin: "AUTOMATIC",
      needsReview: false,
    });
    expect(await spent()).toBe(40);
  });

  test("never sends an unchanged text twice", async () => {
    let calls = 0;
    const translate = async () => {
      calls += 1;
      return { text: "Phone", tokens: 40 };
    };
    await run(translate);
    await run(translate);
    expect(calls).toBe(1);
  });

  test("a person's edit made meanwhile wins", async () => {
    const mine: LabelText = { ...french, language: "EN", text: "Mobile" };
    await run(async () => {
      await system.db.categories.update("PHONE", { texts: [french, mine] });
      return { text: "Phone", tokens: 40 };
    });
    expect((await texts())[1]).toMatchObject({
      text: "Mobile",
      origin: "HUMAN",
    });
  });

  test("sends nothing once the month is full", async () => {
    let calls = 0;
    await run(async () => {
      calls += 1;
      return { text: "Phone", tokens: 40 };
    }, 50);
    expect(calls).toBe(0);
    expect(await texts()).toHaveLength(1);
  });

  test("a provider failure spends nothing and is thrown for the retry", async () => {
    await expect(
      run(async () => {
        throw new Error("down");
      }),
    ).rejects.toThrow("down");
    expect(await spent()).toBe(0);
    expect(await texts()).toHaveLength(1);
  });

  test("a call that was cut is counted and thrown for the retry", async () => {
    await expect(
      run(async () => ({ text: null, tokens: 40, cut: true })),
    ).rejects.toThrow("cut");
    expect(await spent()).toBe(40);
    expect(await texts()).toHaveLength(1);
  });

  test("keeps nothing of an unusable or too long answer", async () => {
    await run(async () => ({ text: "x".repeat(121), tokens: 40 }));
    await run(async () => ({ text: null, tokens: 40 }));
    expect(await texts()).toHaveLength(1);
    expect(await spent()).toBe(80);
  });

  test("a row that is gone is left alone", async () => {
    await run(async () => ({ text: "x", tokens: 1 }), 1_000, {
      ...job,
      id: "NOPE" as "PHONE",
    });
    expect(await spent()).toBe(0);
  });
});
