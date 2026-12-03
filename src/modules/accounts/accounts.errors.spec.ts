import { describe, expect, test } from "bun:test";
import {
  channelUnavailable,
  codeExpired,
  codeInvalid,
  codes,
  credentialsInvalid,
  emailMissing,
  emailNotVerified,
  invalidPhone,
  linkInvalid,
  passwordTooShort,
  phoneRequired,
  suspended,
  unknownCountry,
} from "./accounts.errors";

describe("codes", () => {
  test("are the module's, each under `accounts.errors.`", () => {
    expect(codes).toEqual([
      "accounts.errors.suspended",
      "accounts.errors.unknown-country",
      "accounts.errors.invalid-phone",
      "accounts.errors.channel-unavailable",
      "accounts.errors.code-invalid",
      "accounts.errors.code-expired",
      "accounts.errors.phone-required",
      "accounts.errors.email-not-verified",
      "accounts.errors.email-missing",
      "accounts.errors.credentials-invalid",
      "accounts.errors.password-too-short",
      "accounts.errors.link-invalid",
    ]);
  });
});

describe("refusals", () => {
  test("a suspended account is 403", () => {
    const error = suspended();
    expect(error.extensions["code"]).toBe("accounts.errors.suspended");
    expect(error.extensions["http"]).toMatchObject({ status: 403 });
  });

  test("an unknown country is 400 on `phone`, naming the prefix only", () => {
    const error = unknownCountry("+999600000001");
    expect(error.extensions["code"]).toBe("accounts.errors.unknown-country");
    expect(error.extensions["http"]).toMatchObject({ status: 400 });
    expect(error.extensions["field"]).toBe("phone");
    expect(error.extensions["params"]).toEqual({ prefix: "+999" });
  });

  test("no number is 400 on `phone`, the e-mail channel 400 on `channel`", () => {
    expect(invalidPhone().extensions).toMatchObject({
      code: "accounts.errors.invalid-phone",
      field: "phone",
      http: { status: 400 },
    });
    expect(channelUnavailable().extensions).toMatchObject({
      code: "accounts.errors.channel-unavailable",
      field: "channel",
      http: { status: 400 },
    });
  });

  test("a wrong code is 401 with the attempts left, a gone one 400", () => {
    expect(codeInvalid(3).extensions).toMatchObject({
      code: "accounts.errors.code-invalid",
      field: "code",
      http: { status: 401 },
      params: { attemptsLeft: 3 },
    });
    expect(codeExpired().extensions).toMatchObject({
      code: "accounts.errors.code-expired",
      http: { status: 400 },
    });
  });
});

describe("the e-mail and password refusals", () => {
  test("declaring and claiming need a phone (403 on `phone`) and a proved address (403)", () => {
    expect(phoneRequired().extensions).toMatchObject({
      code: "accounts.errors.phone-required",
      field: "phone",
      http: { status: 403 },
    });
    expect(emailNotVerified().extensions).toMatchObject({
      code: "accounts.errors.email-not-verified",
      http: { status: 403 },
    });
  });

  test("an account with no e-mail has nowhere to mail a link: 400 on `email`", () => {
    expect(emailMissing().extensions).toMatchObject({
      code: "accounts.errors.email-missing",
      field: "email",
      http: { status: 400 },
    });
  });

  test("one 401 for every wrong credential, a 400 for a short password and a dead link", () => {
    expect(credentialsInvalid().extensions).toMatchObject({
      code: "accounts.errors.credentials-invalid",
      http: { status: 401 },
    });
    expect(passwordTooShort(8).extensions).toMatchObject({
      code: "accounts.errors.password-too-short",
      field: "password",
      http: { status: 400 },
      params: { minLength: 8 },
    });
    expect(linkInvalid().extensions).toMatchObject({
      code: "accounts.errors.link-invalid",
      field: "token",
      http: { status: 400 },
    });
  });
});
