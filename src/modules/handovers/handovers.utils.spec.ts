import { describe, expect, test } from "bun:test";
import { isCodeShaped } from "./handovers.rules";
import { newCode } from "./handovers.utils";

describe("newCode", () => {
  test("is six digits, leading zeros kept", () => {
    for (let n = 0; n < 200; n++) expect(isCodeShaped(newCode())).toBe(true);
  });
  test("varies", () => {
    const seen = new Set(Array.from({ length: 50 }, newCode));
    expect(seen.size).toBeGreaterThan(40);
  });
});
