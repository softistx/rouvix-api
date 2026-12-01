import { describe, expect, test } from "bun:test";
import { serverPush } from "./push";

describe("serverPush", () => {
  test("without VAPID keys push is off", () => {
    expect(serverPush(null, false).available).toBe(false);
    expect(serverPush(null, true).available).toBe(false);
  });

  test("with keys outside production the log adapter stands in", () => {
    expect(serverPush("key-1", false).keyId).toBe("key-1");
  });

  test("with keys in production it refuses to start: there is no adapter yet", () => {
    expect(() => serverPush("key-1", true)).toThrow("no Web Push adapter");
  });
});
