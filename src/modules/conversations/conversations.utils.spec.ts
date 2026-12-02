import { describe, expect, test } from "bun:test";
import { isParticipant, otherOf } from "./conversations.utils";

const sides = { finderId: "f", claimantId: "c" };

describe("sides", () => {
  test("only the two are participants", () => {
    expect(isParticipant(sides, "f")).toBe(true);
    expect(isParticipant(sides, "c")).toBe(true);
    expect(isParticipant(sides, "x")).toBe(false);
  });
  test("the other side is the one that is not asking", () => {
    expect(otherOf(sides, "f")).toBe("c");
    expect(otherOf(sides, "c")).toBe("f");
  });
});
