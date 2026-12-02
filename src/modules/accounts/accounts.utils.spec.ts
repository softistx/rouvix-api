import { describe, expect, test } from "bun:test";
import {
  countryOf,
  packChallenge,
  rolesOf,
  smsText,
  unpackChallenge,
} from "./accounts.utils";

describe("countryOf", () => {
  test("reads Cameroon from +237 and nothing from an unserved dial code", () => {
    expect(countryOf("+237600000001")).toBe("CM");
    expect(countryOf("+33600000078")).toBeNull();
  });
});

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

describe("the challenge", () => {
  test("is packed behind its channel and unpacked as it came", () => {
    const packed = packChallenge("sms", "abc.DEF-123_x");
    expect(packed).toBe("sms.abc.DEF-123_x");
    expect(unpackChallenge(packed)).toEqual({
      channel: "sms",
      challenge: "abc.DEF-123_x",
    });
  });

  test("a value of no known channel, or with no challenge, is nobody's", () => {
    expect(unpackChallenge("mail.abc")).toBeNull();
    expect(unpackChallenge("sms.")).toBeNull();
    expect(unpackChallenge("sms")).toBeNull();
    expect(unpackChallenge("")).toBeNull();
  });
});

describe("smsText", () => {
  test("is the code and its lifetime, in the language, and nothing else", () => {
    const fr = smsText("042817", "fr");
    const en = smsText("042817", "en");
    expect(fr).toContain("042817");
    expect(fr).toContain("10 minutes");
    expect(en).toBe(
      "042817 is your Rouvix code. It expires in 10 minutes. Never share it.",
    );
    expect(`${fr}${en}`).not.toMatch(/https?:|\.\w{2,}\/|challenge/i);
  });
});
