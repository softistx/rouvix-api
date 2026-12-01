import { describe, expect, test } from "bun:test";
import { alertLimit, alertNotFound, codes } from "./alerts.errors";

describe("alerts errors", () => {
  test("the limit is a 409 carrying it", () => {
    const error = alertLimit(10);
    expect(error.extensions["code"]).toBe("alerts.errors.limit");
    expect(error.extensions["http"]).toEqual({ status: 409 });
    expect(error.extensions["params"]).toEqual({ limit: 10 });
  });

  test("an alert that is none of the viewer's is a 404", () => {
    const error = alertNotFound();
    expect(error.extensions["code"]).toBe("alerts.errors.alert-not-found");
    expect(error.extensions["http"]).toEqual({ status: 404 });
  });

  test("the inventory lists both", () => {
    expect(codes).toEqual([
      "alerts.errors.limit",
      "alerts.errors.alert-not-found",
    ]);
  });
});
