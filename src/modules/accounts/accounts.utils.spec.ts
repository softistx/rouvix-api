import { describe, expect, test } from "bun:test";
import { countryOf, pictureVersionOf, rolesOf } from "./accounts.utils";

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

describe("pictureVersionOf", () => {
  test("is stable for a URL and changes with it", () => {
    const first = pictureVersionOf("https://m.clavix.test/a/one.png");
    expect(first).toBe(pictureVersionOf("https://m.clavix.test/a/one.png"));
    expect(first).not.toBe(pictureVersionOf("https://m.clavix.test/a/two.png"));
  });
  test("is a positive integer the route accepts, or null with no picture", () => {
    const version = pictureVersionOf("https://m.clavix.test/a/one.png");
    expect(String(version)).toMatch(/^\d{1,10}$/);
    expect(version).toBeGreaterThan(0);
    expect(pictureVersionOf(null)).toBeNull();
  });
});
