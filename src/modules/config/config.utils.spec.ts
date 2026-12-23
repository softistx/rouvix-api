import { describe, expect, test } from "bun:test";
import { languageOf } from "./config.utils";

describe("languageOf", () => {
  test("is English for `en`, French for any other", () => {
    expect(languageOf("en")).toBe("EN");
    expect(languageOf("fr")).toBe("FR");
    expect(languageOf("de")).toBe("FR");
  });
});
