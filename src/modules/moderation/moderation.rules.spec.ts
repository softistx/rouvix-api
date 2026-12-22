import { describe, expect, test } from "bun:test";
import {
  NOTE_MAX,
  noteIssues,
  periodIssues,
  REASON_MAX,
  reasonIssues,
  TRUST_START,
  trustScoreOf,
} from "./moderation.rules";

const none = {
  ageDays: 0,
  handovers: 0,
  failedProofs: 0,
  upheldReports: 0,
  suspensions: 0,
  reviewCount: 0,
  reviewStars: 0,
};

describe("trustScoreOf", () => {
  test("a new account stands at the start score", () => {
    expect(trustScoreOf(none)).toBe(TRUST_START);
  });

  test("age adds a point a month up to 10, handovers 5 each up to 20", () => {
    expect(trustScoreOf({ ...none, ageDays: 95 })).toBe(53);
    expect(trustScoreOf({ ...none, ageDays: 3650 })).toBe(60);
    expect(trustScoreOf({ ...none, handovers: 2 })).toBe(60);
    expect(trustScoreOf({ ...none, handovers: 40 })).toBe(70);
  });

  test("reviews swing it by 10 either way around 3 stars", () => {
    expect(trustScoreOf({ ...none, reviewCount: 2, reviewStars: 10 })).toBe(60);
    expect(trustScoreOf({ ...none, reviewCount: 2, reviewStars: 2 })).toBe(40);
    expect(trustScoreOf({ ...none, reviewCount: 2, reviewStars: 6 })).toBe(50);
  });

  test("an upheld report, a failed proof and a suspension take 15, 10 and 20", () => {
    expect(trustScoreOf({ ...none, upheldReports: 1 })).toBe(35);
    expect(trustScoreOf({ ...none, failedProofs: 1 })).toBe(40);
    expect(trustScoreOf({ ...none, suspensions: 1 })).toBe(30);
    expect(trustScoreOf({ ...none, upheldReports: 1, suspensions: 1 })).toBe(
      15,
    );
  });

  test("stays between 0 and 100", () => {
    expect(trustScoreOf({ ...none, suspensions: 9 })).toBe(0);
    expect(
      trustScoreOf({
        ...none,
        ageDays: 9999,
        handovers: 99,
        reviewCount: 1,
        reviewStars: 5,
      }),
    ).toBeLessThanOrEqual(100);
  });
});

describe("reasonIssues and noteIssues", () => {
  test("a reason is required and bounded", () => {
    expect(reasonIssues("reason", "Arnaque")).toEqual([]);
    expect(reasonIssues("reason", "   ")).toEqual([
      { path: "reason", code: "validation.errors.invalid" },
    ]);
    expect(reasonIssues("reason", null)).toHaveLength(1);
    expect(reasonIssues("reason", "x".repeat(REASON_MAX))).toEqual([]);
    expect(reasonIssues("reason", "x".repeat(REASON_MAX + 1))).toHaveLength(1);
  });

  test("a note is optional and bounded", () => {
    expect(noteIssues("note", null)).toEqual([]);
    expect(noteIssues("note", "x".repeat(NOTE_MAX))).toEqual([]);
    expect(noteIssues("note", "x".repeat(NOTE_MAX + 1))).toHaveLength(1);
  });
});

describe("periodIssues", () => {
  test("refuses, at `to`, a period that ends before it starts", () => {
    const [early, late] = [new Date(1000), new Date(2000)];
    expect(periodIssues(late, early)).toEqual([
      { path: "to", code: "validation.errors.out-of-range" },
    ]);
    expect(periodIssues(early, late)).toEqual([]);
    expect(periodIssues(late, null)).toEqual([]);
    expect(periodIssues(undefined, early)).toEqual([]);
  });
});
