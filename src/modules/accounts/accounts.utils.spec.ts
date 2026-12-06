import { describe, expect, test } from "bun:test";
import { countryOf, pictureKeyOf, rolesOf } from "./accounts.utils";

describe("countryOf", () => {
  test("reads Cameroon from +237 and nothing from an unserved dial code", () => {
    expect(countryOf("+237600000001")).toBe("CM");
    expect(countryOf("+33600000078")).toBeNull();
  });
});

describe("rolesOf", () => {
  test("every account is a USER, a platform admin and a moderator are more", () => {
    expect(rolesOf({ moderator: false, platformAdmin: false })).toEqual([
      "USER",
    ]);
    expect(rolesOf({ moderator: true, platformAdmin: false })).toEqual([
      "USER",
      "MODERATOR",
    ]);
    expect(rolesOf({ moderator: true, platformAdmin: true })).toEqual([
      "USER",
      "MODERATOR",
      "PLATFORM_ADMIN",
    ]);
  });
});

describe("pictureKeyOf", () => {
  const key = "0b9f3c1e-5a7d-4e2b-9c11-3f6d8a2e4b70";
  test("reads the UUID ending the path, extension and query ignored, lowercased", () => {
    expect(pictureKeyOf(`https://m.clavix.test/a/${key}`)).toBe(key);
    expect(
      pictureKeyOf(`https://m.clavix.test/a/${key.toUpperCase()}.png?v=2`),
    ).toBe(key);
  });
  test("is null without a URL or without a UUID", () => {
    expect(pictureKeyOf(null)).toBeNull();
    expect(pictureKeyOf("https://clavix.test/ada.png")).toBeNull();
    expect(pictureKeyOf("not a url")).toBeNull();
  });
});
