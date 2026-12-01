import { describe, expect, test } from "bun:test";
import { isCodeShaped } from "./handovers.rules";
import { isFinder, newCode, sameHash } from "./handovers.utils";

describe("newCode", () => {
  test("is six digits, leading zeros kept", () => {
    for (let n = 0; n < 200; n++) expect(isCodeShaped(newCode())).toBe(true);
  });
  test("varies", () => {
    const seen = new Set(Array.from({ length: 50 }, newCode));
    expect(seen.size).toBeGreaterThan(40);
  });
});

describe("sameHash", () => {
  test("equal hashes match, others and other lengths do not", () => {
    expect(sameHash("ab12", "ab12")).toBe(true);
    expect(sameHash("ab12", "ab13")).toBe(false);
    expect(sameHash("ab12", "ab123")).toBe(false);
  });
});

describe("isFinder", () => {
  test("tells the finder from the claimant", () => {
    expect(isFinder({ finderId: "f" }, "f")).toBe(true);
    expect(isFinder({ finderId: "f" }, "c")).toBe(false);
  });
});
