import { describe, expect, test } from "bun:test";
import {
  codes,
  entryNotFound,
  handoverNotFound,
  invalidStatus,
  staleVersion,
  tooEarly,
} from "./register.errors";

const statusOf = (error: { extensions: Record<string, unknown> }) =>
  error.extensions["http"];

describe("codes", () => {
  test("are the module's, each under `register.errors.`", () => {
    expect(codes).toEqual([
      "register.errors.entry-not-found",
      "register.errors.invalid-status",
      "register.errors.stale-version",
      "register.errors.too-early",
      "register.errors.handover-not-found",
      "register.errors.publish-limit",
    ]);
  });
});

describe("refusals", () => {
  test("carry their code, status and params", () => {
    const notFound = entryNotFound();
    expect(notFound.extensions["code"]).toBe("register.errors.entry-not-found");
    expect(statusOf(notFound)).toEqual({ status: 404 });
    const status = invalidStatus("DESTROYED");
    expect(status.extensions["code"]).toBe("register.errors.invalid-status");
    expect(statusOf(status)).toEqual({ status: 409 });
    expect(status.extensions["params"]).toEqual({ status: "DESTROYED" });
    expect(statusOf(staleVersion())).toEqual({ status: 409 });
    expect(tooEarly(90).extensions["params"]).toEqual({ days: 90 });
    expect(statusOf(handoverNotFound())).toEqual({ status: 404 });
  });
});
