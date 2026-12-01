import { describe, expect, test } from "bun:test";
import {
  badgeEarned,
  isCodeShaped,
  MAX_AHEAD_DAYS,
  proposalIssues,
  REVIEW_DAYS,
  reviewIssues,
  reviewOpen,
} from "./handovers.rules";

const NOW = new Date("2026-12-04T12:00:00Z");
const DAY = 86_400_000;

describe("isCodeShaped", () => {
  test.each(["123456", "000000"])("%s is a code", (code) => {
    expect(isCodeShaped(code)).toBe(true);
  });
  test.each(["12345", "1234567", "12345a", "", " 12345", "١٢٣٤٥٦"])(
    "%j is not",
    (code) => {
      expect(isCodeShaped(code)).toBe(false);
    },
  );
});

describe("proposalIssues", () => {
  test("a time in the next 14 days is fine", () => {
    expect(proposalIssues(new Date(NOW.getTime() + DAY), NOW)).toEqual([]);
    expect(
      proposalIssues(new Date(NOW.getTime() + MAX_AHEAD_DAYS * DAY), NOW),
    ).toEqual([]);
  });
  test("a past time or one too far ahead is refused", () => {
    const bad = [{ path: "at", code: "validation.errors.invalid" as const }];
    expect(proposalIssues(NOW, NOW)).toEqual(bad);
    expect(proposalIssues(new Date(NOW.getTime() - DAY), NOW)).toEqual(bad);
    expect(
      proposalIssues(new Date(NOW.getTime() + (MAX_AHEAD_DAYS + 1) * DAY), NOW),
    ).toEqual(bad);
  });
});

describe("reviewIssues", () => {
  test.each([1, 3, 5])("%d stars are fine", (stars) => {
    expect(reviewIssues({ stars })).toEqual([]);
  });
  test.each([0, 6, 2.5, -1])("%d stars are refused", (stars) => {
    expect(reviewIssues({ stars })).toEqual([
      { path: "stars", code: "validation.errors.invalid" },
    ]);
  });
  test("thanks past 300 characters are too long", () => {
    expect(reviewIssues({ stars: 4, thanks: "a".repeat(301) })).toEqual([
      { path: "thanks", code: "validation.errors.too-long" },
    ]);
    expect(reviewIssues({ stars: 4, thanks: "a".repeat(300) })).toEqual([]);
  });
});

describe("reviewOpen", () => {
  test("open through the 14th day, closed after", () => {
    const at = new Date(NOW.getTime() - REVIEW_DAYS * DAY);
    expect(reviewOpen(at, NOW)).toBe(true);
    expect(reviewOpen(new Date(at.getTime() - 1), NOW)).toBe(false);
    expect(reviewOpen(NOW, NOW)).toBe(true);
  });
});

describe("badgeEarned", () => {
  test.each([
    [3, [4, 4, 4], true],
    [3, [5, 3, 4], true],
    [10, [5, 4], true],
    [2, [5, 5], false],
    [3, [4, 4, 3], false],
    [3, [], false],
    [0, [], false],
  ] as const)("%d handovers, stars %j: %s", (done, stars, expected) => {
    expect(badgeEarned(done, stars)).toBe(expected);
  });
});
