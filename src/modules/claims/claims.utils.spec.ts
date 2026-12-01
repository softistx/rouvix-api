import { describe, expect, test } from "bun:test";
import { answersOf, dayWindowStart, secondsUntilFree } from "./claims.utils";

const now = new Date("2026-12-03T12:00:00Z");

describe("dayWindowStart", () => {
  test("is 24 hours before now", () => {
    expect(dayWindowStart(now).toISOString()).toBe("2026-12-02T12:00:00.000Z");
  });
});

describe("secondsUntilFree", () => {
  test("counts to the moment the oldest claim leaves the window", () => {
    expect(secondsUntilFree(new Date("2026-12-02T13:00:00Z"), now)).toBe(3600);
  });

  test("is at least one second", () => {
    expect(secondsUntilFree(new Date("2026-12-01T00:00:00Z"), now)).toBe(1);
  });
});

describe("answersOf", () => {
  test("pairs each answer, trimmed, with its question", () => {
    expect(answersOf(["Q1", "Q2"], [" Z ", "rouge"])).toEqual([
      { prompt: "Q1", answer: "Z" },
      { prompt: "Q2", answer: "rouge" },
    ]);
  });

  test("a missing answer is empty", () => {
    expect(answersOf(["Q1"], [])).toEqual([{ prompt: "Q1", answer: "" }]);
  });
});
