import { describe, expect, test } from "bun:test";
import { capReached, estimateOf, monthOf } from "./translation-budget.rules";

describe("translation budget", () => {
  test("the estimate grows with the text's bytes", () => {
    const of = (text: string) => estimateOf({ from: "FR", to: "EN", text });
    expect(of("a")).toBeGreaterThan(4 * 3000);
    expect(of("é".repeat(120))).toBeGreaterThan(of("e".repeat(120)));
  });

  test("the month is the UTC one", () => {
    expect(monthOf(new Date("2026-12-31T23:30:00Z"))).toBe("2026-12");
  });

  test("closed at the cap or once stopped there, open under a higher one", () => {
    expect(capReached(undefined, 0)).toBe(true);
    expect(capReached(undefined, 10)).toBe(false);
    expect(capReached({ tokens: 10, stoppedAt: null }, 10)).toBe(true);
    expect(capReached({ tokens: 5, stoppedAt: 10 }, 10)).toBe(true);
    expect(capReached({ tokens: 5, stoppedAt: 10 }, 20)).toBe(false);
  });
});
