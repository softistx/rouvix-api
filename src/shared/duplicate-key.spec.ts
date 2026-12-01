import { describe, expect, test } from "bun:test";
import { isDuplicate } from "./duplicate-key";

describe("isDuplicate", () => {
  test("is true for a unique-index failure only", () => {
    expect(isDuplicate({ code: 11000 })).toBe(true);
    expect(
      isDuplicate(Object.assign(new Error("E11000"), { code: 11000 })),
    ).toBe(true);
    expect(isDuplicate({ serverCode: 11000 })).toBe(true);
    expect(isDuplicate({ code: 121 })).toBe(false);
    expect(isDuplicate({ serverCode: 112 })).toBe(false);
    expect(isDuplicate(new Error("down"))).toBe(false);
    expect(isDuplicate(null)).toBe(false);
    expect(isDuplicate("11000")).toBe(false);
  });
});
