import { describe, expect, test } from "bun:test";
import {
  dateIssues,
  destructionDue,
  FROM,
  isPublishedEdit,
  photoIssues,
} from "./register.rules";

const today = new Date("2026-12-01T12:00:00Z");

describe("FROM", () => {
  test("only a stored item is published, only a published one handed over", () => {
    expect(FROM.publish).toEqual(["STORED"]);
    expect(FROM.handOver).toEqual(["PUBLISHED"]);
    expect(FROM.destroy).toEqual(["STORED", "PUBLISHED"]);
  });
});

describe("dateIssues", () => {
  test("a day in the future is out of range, today and before pass", () => {
    expect(dateIssues(new Date("2026-12-02T00:00:00Z"), today)).toEqual([
      { path: "foundAt", code: "validation.errors.out-of-range" },
    ]);
    expect(dateIssues(new Date("2026-12-01T00:00:00Z"), today)).toEqual([]);
    expect(dateIssues(undefined, today)).toEqual([]);
  });
});

describe("photoIssues", () => {
  test("flags a sixth photo, a repeated key and a key that is not free", () => {
    const free = new Set(["a", "b", "c", "d", "e", "f"]);
    expect(
      photoIssues(["a", "b", "c", "d", "e", "f"], free).map((i) => i.path),
    ).toEqual(["photoKeys"]);
    expect(photoIssues(["a", "a", "z"], free)).toEqual([
      {
        path: "photoKeys.1",
        code: "listings.errors.photo-invalid",
        params: { reason: "duplicate" },
      },
      {
        path: "photoKeys.2",
        code: "listings.errors.photo-invalid",
        params: { reason: "unknown" },
      },
    ]);
  });
});

describe("isPublishedEdit", () => {
  test("a published entry changes where it lies and who brought it only", () => {
    expect(isPublishedEdit(["storage", "receivedFrom"])).toBe(true);
    expect(isPublishedEdit(["storage", "title"])).toBe(false);
  });
});

describe("destructionDue", () => {
  test("is the reception plus the delay in days", () => {
    expect(
      destructionDue(new Date("2026-01-01T00:00:00Z"), 90).toISOString(),
    ).toBe("2026-04-01T00:00:00.000Z");
  });
});
