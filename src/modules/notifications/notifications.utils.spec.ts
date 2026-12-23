import { describe, expect, test } from "bun:test";
import {
  choicesOf,
  languageOf,
  preferenceRows,
  recipientOf,
  textOf,
} from "./notifications.utils";

describe("textOf", () => {
  test("a string, else the empty one", () => {
    expect(textOf({ a: "x", b: 1 }, "a")).toBe("x");
    expect(textOf({ b: 1 }, "b")).toBe("");
    expect(textOf({}, "c")).toBe("");
  });
});

describe("languageOf", () => {
  test("English when asked, French otherwise", () => {
    expect(languageOf("en-GB")).toBe("en");
    expect(languageOf("fr")).toBe("fr");
    expect(languageOf("de")).toBe("fr");
  });
});

describe("recipientOf", () => {
  test("is the issuer and the account", () => {
    expect(recipientOf("https://id.example", "a1")).toEqual({
      iss: "https://id.example",
      sub: "a1",
    });
  });
});

describe("preferences", () => {
  test("rows become choices per type, null clearing one", () => {
    expect(
      choicesOf([
        { type: "MATCH", channel: "PUSH", enabled: false },
        { type: "MATCH", channel: "MAIL" },
        { type: "CLAIM", channel: "IN_APP", enabled: true },
      ]),
    ).toEqual({
      MATCH: { push: false, mail: null },
      CLAIM: { inApp: true },
    });
  });

  test("effective choices become one row per type and channel", () => {
    expect(
      preferenceRows({ MATCH: { inApp: true, push: true, mail: false } }),
    ).toEqual([
      { type: "MATCH", channel: "IN_APP", enabled: true },
      { type: "MATCH", channel: "PUSH", enabled: true },
      { type: "MATCH", channel: "MAIL", enabled: false },
    ]);
  });
});
