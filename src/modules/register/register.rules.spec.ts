import { describe, expect, test } from "bun:test";
import {
  dateIssues,
  destructionCutoff,
  destructionDue,
  entryDocumentIssues,
  FROM,
  isPublishedEdit,
  photoIssues,
  rangeIssues,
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

describe("rangeIssues", () => {
  test("only a range ending before it starts is refused", () => {
    expect(rangeIssues("2026-12-02", "2026-12-01")).toEqual([
      { path: "receivedBefore", code: "validation.errors.out-of-range" },
    ]);
    expect(rangeIssues("2026-12-01", "2026-12-01")).toEqual([]);
    expect(rangeIssues(undefined, "2026-12-01")).toEqual([]);
    expect(rangeIssues("2026-12-01", null)).toEqual([]);
  });
});

describe("destructionCutoff", () => {
  test("an item received at the cutoff is due exactly now", () => {
    const cutoff = destructionCutoff(today, 30);
    expect(destructionDue(cutoff, 30)).toEqual(today);
  });
});

describe("entryDocumentIssues", () => {
  test("refuses a sixth key, a doubled one and one that is not free", () => {
    const six = ["a", "b", "c", "d", "e", "f"];
    expect(entryDocumentIssues(six, new Set(six))).toEqual([
      {
        path: "documentKeys",
        code: "validation.errors.too-many",
        params: { max: 5 },
      },
    ]);
    expect(
      entryDocumentIssues(["a", "a", "z"], new Set(["a"])).map((i) => i.path),
    ).toEqual(["documentKeys.1", "documentKeys.2"]);
    expect(entryDocumentIssues(["a"], new Set(["a"]))).toEqual([]);
  });
});
