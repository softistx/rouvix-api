import { beforeEach, describe, expect, test } from "bun:test";
import { mongo } from "@/config/db";
import { cameroon } from "~/countries";
import { clearDatabase, resetConfig } from "~/db";
import { issuesOf } from "~/refusals";
import { CountriesService, type CountryInput } from "./countries.service";

const requested: unknown[] = [];
const service = new CountriesService(
  mongo,
  {
    request: (job) => void requested.push(job),
  },
  cameroon,
);
const set = (over: Parameters<typeof input>[0] = {}) =>
  service.set(input(over), "FR");
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  requested.length = 0;
});

const input = (over: Partial<CountryInput> = {}): CountryInput => ({
  code: "RW",
  labels: [
    { language: "FR", label: "Rwanda" },
    { language: "EN", label: "Rwanda" },
  ],
  dialCode: "+250",
  phonePattern: "^\\+250\\d{9}$",
  documentTypes: ["CNI", "PASSPORT"],
  languages: ["FR"],
  mapCenter: { latitude: -1.9, longitude: 29.9 },
  mapZoom: 6,
  idNumberPatterns: [{ documentType: "CNI", pattern: "^\\d{8}$" }],
  ...over,
});

describe("the seed", () => {
  test("Cameroon is there, with its prefix, document types, patterns and map centre", async () => {
    const cameroon = await service.find("CM");
    expect(cameroon).toMatchObject({
      texts: [{ text: "Cameroun" }, { text: "Cameroon" }],
      dialCode: "+237",
      languages: ["FR", "EN"],
      active: true,
    });
    expect(cameroon?.documentTypes).toContain("CNI");
    expect(cameroon?.mapCenter.latitude).toBeGreaterThan(0);
    expect(cameroon?.idNumberPatterns.length).toBeGreaterThan(0);
    for (const { documentType, pattern } of cameroon?.idNumberPatterns ?? []) {
      expect(cameroon?.documentTypes).toContain(documentType);
      expect(() => new RegExp(pattern)).not.toThrow();
    }
  });

  test("its phone pattern accepts a fake Cameroon number and refuses a foreign one", async () => {
    const pattern = new RegExp((await service.find("CM"))?.phonePattern ?? "");
    expect(pattern.test("+237600000001")).toBe(true);
    expect(pattern.test("+33600000001")).toBe(false);
    expect(pattern.test("+23760000")).toBe(false);
  });
});

describe("set", () => {
  test("adds a country, then replaces it, stamping the actor", async () => {
    const made = await set();
    expect(made).toMatchObject({ _id: "RW", active: true, version: 0 });
    const again = await set({
      labels: [
        { language: "FR", label: "Rwanda" },
        { language: "EN", label: "Rwanda!" },
      ],
      active: false,
    });
    expect(again).toMatchObject({
      texts: [{ text: "Rwanda" }, { text: "Rwanda!" }],
      active: false,
    });
    expect(again.version).toBeGreaterThan(made.version);
    // The seeded countries, and the new one.
    expect(await mongo.db.countries.count({})).toBe(19);
  });

  test("two sets of one new code at once leave one country", async () => {
    await Promise.all([set(), set({ mapZoom: 7 })]);
    expect(await mongo.db.countries.count({ _id: "RW" })).toBe(1);
  });

  test("a bad pattern or an unknown document type is one invalid-input with each issue", async () => {
    const issues = await issuesOf(
      set({
        phonePattern: "(",
        documentTypes: ["CNI", "NOPE"],
        idNumberPatterns: [],
      }),
    );
    expect(issues.map((i) => `${i.path}:${i.code}`)).toEqual([
      "phonePattern:validation.errors.invalid-format",
      "documentTypes.1:config.errors.document-type-unknown",
    ]);
    expect(await service.find("RW")).toBeUndefined();
  });

  test("a document type of an inactive category is refused", async () => {
    await mongo.db.categories.update("PASSPORT", { active: false });
    const issues = await issuesOf(set());
    expect(issues.map((i) => i.path)).toEqual(["documentTypes.1"]);
  });
});

describe("list and active", () => {
  test("an inactive country is out of the public list and not active", async () => {
    await set({ active: false });
    expect((await service.list(false)).map((c) => c._id)).toEqual(["CM"]);
    const all = (await service.list(true)).map((c) => c._id);
    expect(all).toContain("RW");
    expect(all).toHaveLength(19);
    expect(await service.active("RW")).toBeUndefined();
    expect((await service.active("CM"))?._id).toBe("CM");
  });
});

describe("labels", () => {
  test("a language left out keeps its text, null drops it, the last is kept", async () => {
    await set();
    const kept = await set({ labels: [{ language: "FR", label: "Neuf" }] });
    expect(kept?.texts).toMatchObject([
      { language: "FR", text: "Neuf", needsReview: false },
      { language: "EN", needsReview: true },
    ]);
    const dropped = await set({ labels: [{ language: "EN", label: null }] });
    expect(dropped?.texts?.map((t) => t.language)).toEqual(["FR"]);
    const issues = await issuesOf(
      set({ labels: [{ language: "FR", label: null }] }),
    );
    expect(issues.map((i) => `${i.path}:${i.code}`)).toEqual([
      "labels:validation.errors.required",
    ]);
  });

  test("a missing language asks for a translation once saved", async () => {
    await set({ labels: [{ language: "FR", label: "Seul" }] });
    expect(requested).toEqual([{ kind: "country", id: "RW", source: "FR" }]);
    requested.length = 0;
    await set({
      labels: [
        { language: "FR", label: "Seul" },
        { language: "EN", label: "Alone" },
      ],
    });
    expect(requested).toEqual([]);
  });
});
