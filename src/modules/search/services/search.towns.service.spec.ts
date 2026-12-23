import { beforeEach, describe, expect, test } from "bun:test";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase, resetConfig } from "~/db";
import { foundContent, listingsAs, lostContent } from "~/listings";
import { publishFound, publishLost } from "~/search";

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});

type Me = Awaited<ReturnType<typeof listingsAs>>;

const found = (me: Me, city: string | null) =>
  publishFound(me, {
    place: { ...foundContent().place, city },
  });

const towns = (
  me: Me,
  filter: Parameters<typeof me.services.search.towns>[0] = {},
  first = 20,
) => me.services.search.towns(filter, first);

describe("the towns of the open listings", () => {
  test("one row per folded name, the most frequent spelling, by count then name", async () => {
    const me = await listingsAs(kit);
    for (const city of ["Yaoundé", "Yaoundé", "yaounde", "Kribi", "Buéa"]) {
      await found(me, city);
    }
    await found(me, null);
    expect(await towns(me)).toEqual([
      { name: "Yaoundé", count: 3 },
      { name: "Buéa", count: 1 },
      { name: "Kribi", count: 1 },
    ]);
    expect(await towns(me, {}, 1)).toEqual([{ name: "Yaoundé", count: 3 }]);
  });

  test("a count is what the search finds for that town", async () => {
    const me = await listingsAs(kit);
    for (const city of ["Douala", " DOUALA ", "Douala Bassa"]) {
      await found(me, city);
    }
    for (const town of await towns(me)) {
      const page = await me.services.search.search(
        { city: town.name },
        { first: 1, after: null },
        "DATE",
      );
      expect(page.totalCount).toBe(town.count);
    }
    expect(await towns(me)).toHaveLength(2);
  });

  test("only open listings, and no ID document's town", async () => {
    const me = await listingsAs(kit);
    const closed = await found(me, "Kribi");
    await me.listings.close(me.viewer, closed._id.toHexString(), "OTHER");
    const lostId = await publishLost(me, {
      categoryKey: "DOCUMENT",
      documentType: "CNI",
      place: { ...lostContent().place, city: "Marie Ngono" },
    });
    expect(lostId.status).toBe("OPEN");
    expect(await towns(me)).toEqual([]);
  });

  test("words anywhere in the name, in any order, accents folded", async () => {
    const me = await listingsAs(kit);
    await found(me, "Nkongsamba Énorme");
    await found(me, "Bafoussam");
    const names = async (text: string) =>
      (await towns(me, { text })).map((town) => town.name);
    expect(await names("fouss")).toEqual(["Bafoussam"]);
    expect(await names("enorme kong")).toEqual(["Nkongsamba Énorme"]);
    expect(await names("kong zzz")).toEqual([]);
    expect(await names("(")).toHaveLength(2);
  });

  test("one country's towns", async () => {
    const me = await listingsAs(kit);
    await found(me, "Kribi");
    expect(await towns(me, { countryCode: "CM" })).toEqual([
      { name: "Kribi", count: 1 },
    ]);
    expect(await towns(me, { countryCode: "GA" })).toEqual([]);
  });
});
