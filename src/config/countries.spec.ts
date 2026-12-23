import { describe, expect, test } from "bun:test";
import { serverCountries } from "./countries";

describe("serverCountries", () => {
  test("reads the seeded countries, with Cameroon as the fallback", async () => {
    const countries = serverCountries();
    await countries.loaded();
    expect(countries.fallback).toBe("CM");
    expect(countries.ofPhone("+237600000001")).toBe("CM");
  });
});
