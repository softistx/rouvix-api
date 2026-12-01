import { describe, expect, test } from "bun:test";
import {
  alertLimit,
  alertNotFound,
  codes,
  tooManyAlerts,
} from "./alerts.errors";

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

  test("too many alerts a day is a 429 with the wait in seconds and minutes", () => {
    const error = tooManyAlerts(90);
    expect(error.extensions["code"]).toBe("alerts.errors.too-many-alerts");
    expect(error.extensions["http"]).toEqual({ status: 429 });
    expect(error.extensions["params"]).toEqual({ retryAfter: 90, minutes: 2 });
  });

  test("the inventory lists all three", () => {
    expect(codes).toEqual([
      "alerts.errors.limit",
      "alerts.errors.alert-not-found",
      "alerts.errors.too-many-alerts",
    ]);
  });
});
