import { describe, expect, test } from "bun:test";
import { entriesFilter, hasSearch } from "./register.search";

const categories = [
  { _id: "WALLET_BAG", labels: { fr: "Portefeuille ou sac", en: "Wallet" } },
  { _id: "PHONE", labels: { fr: "Téléphone", en: "Phone" } },
];

type Or = Array<Record<string, unknown>>;
const clauses = (search: string) =>
  (entriesFilter({ search }, categories) as { $and?: Array<{ $or: Or }> })
    .$and ?? [];
const fieldsOf = (clause: { $or: Or } | undefined) =>
  clause?.$or.flatMap((part) => Object.keys(part));

describe("hasSearch", () => {
  test("punctuation and blanks are no search", () => {
    for (const typed of [undefined, null, "", "   ", "?! - ..."]) {
      expect(hasSearch(typed)).toBe(false);
    }
    expect(hasSearch("n°12")).toBe(true);
  });
});

describe("entriesFilter", () => {
  test("nothing asked, and a punctuation search, narrow nothing", () => {
    expect(entriesFilter({}, categories)).toEqual({});
    expect(entriesFilter({ search: " .!? " }, categories)).toEqual({});
  });

  test("status, category and days are combined, the last day included", () => {
    expect(
      entriesFilter(
        {
          status: "STORED",
          categoryKey: "PHONE",
          receivedAfter: "2026-12-01",
          receivedBefore: "2026-12-02",
        },
        categories,
      ),
    ).toEqual({
      status: "STORED",
      categoryKey: "PHONE",
      receivedAt: {
        $gte: new Date("2026-12-01T00:00:00.000Z"),
        $lt: new Date("2026-12-03T00:00:00.000Z"),
      },
    });
  });

  test("each of the first four words is looked for on its own", () => {
    expect(clauses("un deux trois quatre cinq")).toHaveLength(4);
  });

  test("a word matches the texts, whatever their accents", () => {
    const [clause] = clauses("telephone");
    expect(fieldsOf(clause)).toEqual([
      "title",
      "receivedFrom",
      "description",
      "categoryKey",
    ]);
    const pattern = clause?.$or[0]?.["title"] as RegExp;
    expect(pattern.test("Un Téléphone noir")).toBe(true);
    expect(clause?.$or[3]).toEqual({ categoryKey: { $in: ["PHONE"] } });
  });

  test("digits are looked for in the number too", () => {
    expect(fieldsOf(clauses("12")[0])).toContain("$expr");
    expect(fieldsOf(clauses("a12")[0])).not.toContain("$expr");
  });
});
