import { describe, expect, test } from "bun:test";
import { signInPatch } from "./accounts.rules";

const fresh = { phone: "+237600000001", name: null, countryCode: null };

describe("signInPatch", () => {
  test("a new account gets its country, its language and the name it gave", () => {
    expect(
      signInPatch(fresh, { displayName: " Aïcha ", language: "en" }),
    ).toEqual({ name: "Aïcha", countryCode: "CM", locale: "en" });
  });

  test("a new account that gave no name gets no name", () => {
    expect(signInPatch(fresh, { displayName: null, language: "fr" })).toEqual({
      countryCode: "CM",
      locale: "fr",
    });
    expect(signInPatch(fresh, { displayName: "  ", language: "fr" })).toEqual({
      countryCode: "CM",
      locale: "fr",
    });
  });

  test("an account that has them keeps them: a typed name never replaces a name", () => {
    const known = { ...fresh, name: "Aïcha", countryCode: "CM" };
    expect(
      signInPatch(known, { displayName: "Someone else", language: "en" }),
    ).toEqual({});
  });

  test("an account named but without a country gets the country alone, not a new language", () => {
    expect(
      signInPatch(
        { ...fresh, name: "Aïcha" },
        { displayName: null, language: "en" },
      ),
    ).toEqual({ countryCode: "CM" });
  });
});
