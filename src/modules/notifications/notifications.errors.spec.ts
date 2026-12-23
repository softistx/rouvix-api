import { describe, expect, test } from "bun:test";
import { NotifyError } from "@softistx/notify";
import { codes, refusedAs } from "./notifications.errors";

describe("codes", () => {
  test("are the module's, each under `notifications.errors.`", () => {
    expect(codes).toEqual([
      "notifications.errors.push-unavailable",
      "notifications.errors.invalid-subscription",
      "notifications.errors.invalid-argument",
      "notifications.errors.unknown-type",
      "notifications.errors.unknown-channel",
      "notifications.errors.channel-locked",
    ]);
  });
});

describe("refusedAs", () => {
  test.each([
    ["push-unavailable", 503],
    ["invalid-subscription", 400],
    ["channel-locked", 409],
  ] as const)("words %s with its status", (code, status) => {
    const error = refusedAs(new NotifyError(code)) as {
      extensions: Record<string, unknown>;
    };
    expect(error.extensions["code"]).toBe(`notifications.errors.${code}`);
    expect(error.extensions["http"]).toMatchObject({ status });
  });

  test("leaves anything else as it was", () => {
    const failure = new Error("store down");
    expect(refusedAs(failure)).toBe(failure);
  });
});
