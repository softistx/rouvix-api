import { describe, expect, test } from "bun:test";
import {
  candidateFilter,
  clamp01,
  mean,
  overlap,
  round3,
  sameFolded,
  wordsOf,
} from "./matching.utils";

describe("words", () => {
  test("folds accents and case and drops short words", () => {
    expect([...wordsOf("Le Téléphone NOIR, de Léa")].sort()).toEqual([
      "léa".normalize("NFD").replace(/\p{M}/gu, ""),
      "noir",
      "telephone",
    ]);
  });

  test("overlap is Dice, null when a side has no word", () => {
    expect(overlap(wordsOf("sac noir"), wordsOf("sac noir"))).toBe(1);
    expect(overlap(wordsOf("sac noir"), wordsOf("sac rouge"))).toBe(0.5);
    expect(overlap(wordsOf("sac"), wordsOf(""))).toBeNull();
  });

  test("two texts are the same folded when their words are", () => {
    expect(sameFolded("Jean E.", "jean  e")).toBe(true);
    expect(sameFolded("Jean E.", "Paul D.")).toBe(false);
  });
});

describe("numbers", () => {
  test("clamp, round, mean", () => {
    expect(clamp01(-1)).toBe(0);
    expect(clamp01(2)).toBe(1);
    expect(round3(0.12345)).toBe(0.123);
    expect(mean([1, null, 0])).toBe(0.5);
    expect(mean([null])).toBeNull();
  });
});

describe("the candidates' filter", () => {
  const base = {
    authorId: "00000000-0000-7000-8000-000000000001",
    countryCode: "CM",
    categoryKey: "PHONE",
    documentType: null,
    date: new Date("2026-11-20T00:00:00.000Z"),
    place: { point: { coordinates: [9.7, 4.05] as const }, radiusM: 500 },
    idNumberHash: null,
  };
  const limits = { slackMs: 2 * 86_400_000, marginM: 2_000, blurM: 500 };

  test("a lost listing looks for open found ones of another author, from two days before, in its area", () => {
    const filter = candidateFilter({ ...base, kind: "LOST" }, limits);
    expect(filter).toMatchObject({
      kind: "FOUND",
      status: "OPEN",
      authorId: { $ne: base.authorId },
      countryCode: "CM",
      categoryKey: "PHONE",
      documentType: null,
      date: { $gte: new Date("2026-11-18T00:00:00.000Z") },
    });
    expect(filter["geo"]).toBeDefined();
  });

  test("a found listing looks for lost ones up to two days after", () => {
    const filter = candidateFilter({ ...base, kind: "FOUND" }, limits);
    expect(filter).toMatchObject({
      kind: "LOST",
      date: { $lte: new Date("2026-11-22T00:00:00.000Z") },
    });
    expect(filter["geo"]).toBeUndefined();
  });

  test("an ID document with a number hash also finds the same hash anywhere", () => {
    const hash = "d".repeat(64);
    const filter = candidateFilter(
      { ...base, kind: "FOUND", documentType: "CNI", idNumberHash: hash },
      limits,
    );
    expect(filter["$or"]).toHaveLength(2);
    expect((filter["$or"] as object[])[1]).toMatchObject({
      idNumberHash: hash,
      documentType: "CNI",
      kind: "LOST",
    });
  });
});
