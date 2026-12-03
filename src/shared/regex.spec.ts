import { describe, expect, test } from "bun:test";
import { escapeRegex } from "./regex";

describe("escapeRegex", () => {
  test("escapes every pattern character", () => {
    expect(escapeRegex("a.b*(c)[d]\\")).toBe("a\\.b\\*\\(c\\)\\[d\\]\\\\");
  });

  test("the escaped text matches itself only", () => {
    const pattern = new RegExp(escapeRegex("a.b"));
    expect(pattern.test("a.b")).toBe(true);
    expect(pattern.test("axb")).toBe(false);
  });

  test("leaves plain text alone", () => {
    expect(escapeRegex("Awa 12")).toBe("Awa 12");
  });
});
