import { describe, expect, test } from "bun:test";
import { maskEmail } from "./email";

describe("maskEmail", () => {
  test("keeps the first letter and the domain", () => {
    expect(maskEmail("marie@example.com")).toBe("m••••@example.com");
    expect(maskEmail("a@example.com")).toBe("a@example.com");
  });

  test("masks what is no address", () => {
    expect(maskEmail("nonsense")).toBe("•••");
  });
});
