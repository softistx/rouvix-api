import { describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { eventOf, listingContentOf, patchOf } from "./register.utils";

const entry = {
  categoryKey: "BAG",
  title: "Sac noir",
  description: null,
  foundAt: new Date("2026-11-30T00:00:00Z"),
  photoKeys: ["k1"],
};
const extra = {
  documentType: null,
  attributes: {},
  questions: [{ prompt: "Marque ?", answer: "Nike" }],
} as never;
const organisation = {
  _id: new ObjectId(),
  countryCode: "CM",
  name: "Mairie",
  address: null,
  city: "Douala",
  location: {
    type: "Point" as const,
    coordinates: [9.7, 4.05] as [number, number],
  },
};

describe("eventOf", () => {
  test("is the line of the history", () => {
    const at = new Date();
    expect(eventOf("a1", "EDITED", at)).toEqual({
      at,
      by: "a1",
      type: "EDITED",
      detail: null,
    });
  });
});

describe("listingContentOf", () => {
  test("keeps the item at the organisation, labelled by its address or name", () => {
    const content = listingContentOf(entry, organisation, extra);
    expect(content).toMatchObject({
      countryCode: "CM",
      title: "Sac noir",
      photoKeys: ["k1"],
      date: "2026-11-30",
      place: { label: "Mairie", keptAt: "AT_ORGANISATION", city: "Douala" },
    });
  });

  test("is null without a map point", () => {
    expect(
      listingContentOf(entry, { ...organisation, location: null }, extra),
    ).toBeNull();
  });
});

describe("patchOf", () => {
  test("keeps only the fields given and clears the optional ones with null", () => {
    expect(patchOf({})).toEqual({});
    expect(
      patchOf({ title: "", categoryKey: null, description: null }),
    ).toEqual({
      description: null,
    });
    const patch = patchOf({
      title: "Sac",
      foundAt: "2026-11-30",
      storage: { shelf: "A" },
      photoKeys: ["k"],
      receivedFrom: null,
    });
    expect(patch).toMatchObject({
      title: "Sac",
      receivedFrom: null,
      photoKeys: ["k"],
      storage: { shelf: "A", box: null },
    });
    expect(patch.foundAt).toBeInstanceOf(Date);
  });
});
