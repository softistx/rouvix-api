import { describe, expect, test } from "bun:test";
import { codes, matchNotFound } from "./matching.errors";

describe("matching errors", () => {
  test("a match that is none of the viewer's is a 404 with its code", () => {
    const error = matchNotFound();
    expect(error.extensions["code"]).toBe("matching.errors.match-not-found");
    expect(error.extensions["http"]).toEqual({ status: 404 });
  });

  test("the inventory lists the code", () => {
    expect(codes).toEqual(["matching.errors.match-not-found"]);
  });
});
