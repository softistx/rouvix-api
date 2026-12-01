import { describe, expect, test } from "bun:test";
import { sameHash } from "./same-hash";

describe("sameHash", () => {
  test("equal hashes match, others and other lengths do not", () => {
    expect(sameHash("ab12", "ab12")).toBe(true);
    expect(sameHash("ab12", "ab13")).toBe(false);
    expect(sameHash("ab12", "ab123")).toBe(false);
  });
});
