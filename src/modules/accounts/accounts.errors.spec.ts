import { describe, expect, test } from "bun:test";
import {
  codes,
  emailNotVerified,
  invalidPhone,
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

  test("no number is 400 on `phone`", () => {
    expect(invalidPhone().extensions).toMatchObject({
      code: "accounts.errors.invalid-phone",
      field: "phone",
      http: { status: 400 },
    });
  });
});

describe("the declaring refusals", () => {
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
});
