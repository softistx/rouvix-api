import { describe, expect, test } from "bun:test";
import { codes, notLost, notPublished } from "./documents.errors";

describe("documents errors", () => {
  test("each refusal carries its code and status", () => {
    const table = [
      [notLost(), "not-lost"],
      [notPublished(), "not-published"],
    ] as const;
    for (const [error, slug] of table) {
      expect(error.extensions["code"]).toBe(`documents.errors.${slug}`);
      expect((error.extensions["http"] as { status: number }).status).toBe(409);
    }
  });

  test("the inventory lists every code once", () => {
    expect(new Set(codes).size).toBe(2);
  });
});
