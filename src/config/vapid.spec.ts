import { describe, expect, test } from "bun:test";
import { vapidKeyId, vapidKeyIdOf } from "./vapid";

const pub = "A".repeat(87);

const short = { read: () => "secret-too-short", mode: () => 0o100600 };

describe("vapidKeyIdOf", () => {
  test("refuses a key file readable by group or other", () => {
    expect(() =>
      vapidKeyIdOf(pub, "/k", {
        read: () => "B".repeat(43),
        mode: () => 0o100644,
      }),
    ).toThrow("readable by group or other");
  });

  test("derives a stable id from the public key once the file reads", () => {
    const id = vapidKeyIdOf(pub, "/run/secrets/vapid_key", {
      read: () => `${"B".repeat(43)}\n`,
      mode: () => 0o100600,
    });
    expect(id).toBe(vapidKeyId(pub));
    expect(id).toHaveLength(16);
    expect(vapidKeyId("C".repeat(87))).not.toBe(id);
  });

  test("refuses a missing path, an unreadable file and a malformed key, never naming the content", () => {
    expect(() => vapidKeyIdOf(pub, undefined)).toThrow("is unset");
    expect(() =>
      vapidKeyIdOf(pub, "/nope", {
        mode: () => {
          throw Object.assign(new Error("x"), { code: "ENOENT" });
        },
      }),
    ).toThrow("cannot read /nope (ENOENT)");
    expect(() => vapidKeyIdOf(pub, "/k", short)).toThrow(
      "does not hold a 43-character",
    );
    expect(() => vapidKeyIdOf(pub, "/k", short)).not.toThrow(
      "secret-too-short",
    );
  });
});
