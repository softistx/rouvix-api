import { describe, expect, test } from "bun:test";
import { last4Key } from "./last4";

describe("last4Key", () => {
  test("the ending is compared folded, separators dropped", () => {
    expect(last4Key("58-46")).toBe("5846");
    expect(last4Key("ab12")).toBe("AB12");
    expect(last4Key("12345")).toBeNull();
    expect(last4Key("12")).toBeNull();
  });
});
