import { describe, expect, test } from "bun:test";
import { vapidKeyId, vapidKeyIdOf } from "./vapid";

const pub = "A".repeat(87);

describe("vapidKeyIdOf", () => {
  test("derives a stable id from the public key once the file reads", () => {
    const id = vapidKeyIdOf(
      pub,
      "/run/secrets/vapid_key",
      () => `${"B".repeat(43)}\n`,
    );
    expect(id).toBe(vapidKeyId(pub));
    expect(id).toHaveLength(16);
    expect(vapidKeyId("C".repeat(87))).not.toBe(id);
  });

  test("refuses a missing path, an unreadable file and a malformed key, never naming the content", () => {
    expect(() => vapidKeyIdOf(pub, undefined)).toThrow("is unset");
    expect(() =>
      vapidKeyIdOf(pub, "/nope", () => {
        throw new Error("ENOENT");
      }),
    ).toThrow("cannot read /nope");
    expect(() => vapidKeyIdOf(pub, "/k", () => "secret-too-short")).toThrow(
      "does not hold a 43-character",
    );
    expect(() => vapidKeyIdOf(pub, "/k", () => "secret-too-short")).not.toThrow(
      "secret-too-short",
    );
  });
});
