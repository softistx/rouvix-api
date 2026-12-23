import { describe, expect, test } from "bun:test";
import { rolesOf } from "./accounts.utils";

describe("rolesOf", () => {
  test("every account is a USER, a platform admin and a moderator are more", () => {
    expect(rolesOf({ moderator: false, platformAdmin: false })).toEqual([
      "USER",
    ]);
    expect(rolesOf({ moderator: true, platformAdmin: false })).toEqual([
      "USER",
      "MODERATOR",
    ]);
    expect(rolesOf({ moderator: true, platformAdmin: true })).toEqual([
      "USER",
      "MODERATOR",
      "PLATFORM_ADMIN",
    ]);
  });
});
