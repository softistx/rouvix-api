import { describe, expect, test } from "bun:test";
import {
  CredentialError,
  MailThrottledError,
  StoreFailure,
  TokenError,
  UserInactiveError,
  UserInvalidError,
} from "@softistx/janus";
import {
  channelUnavailable,
  codeExpired,
  codeInvalid,
  codes,
  credentialsInvalid,
  emailMissing,
  emailNotVerified,
  fromCredentials,
  fromJanus,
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

describe("fromJanus", () => {
  const error = (
    reason: "TOKEN_UNKNOWN" | "TOKEN_SPENT" | "TOKEN_EXPIRED" | "TOKEN_STALE",
  ) => new TokenError(reason, "a message");

  test("a wrong code keeps its attempts, a spent, unknown or expired one is code-expired", () => {
    const wrong = new TokenError("CODE_INVALID", "wrong", { attemptsLeft: 2 });
    expect(fromJanus(wrong)).toMatchObject({
      extensions: {
        code: "accounts.errors.code-invalid",
        params: { attemptsLeft: 2 },
      },
    });
    for (const reason of [
      "TOKEN_UNKNOWN",
      "TOKEN_SPENT",
      "TOKEN_EXPIRED",
      "TOKEN_STALE",
    ] as const) {
      expect(fromJanus(error(reason))).toMatchObject({
        extensions: { code: "accounts.errors.code-expired" },
      });
    }
  });

  test("the number's throttle is the 429, a bad number the 400, an inactive account the 403", () => {
    expect(
      fromJanus(new MailThrottledError("too many", { retryAfter: 90 })),
    ).toMatchObject({
      extensions: {
        code: "throttle.errors.too-many",
        params: { retryAfter: 90, minutes: 2 },
      },
    });
    expect(fromJanus(new UserInvalidError("bad"))).toMatchObject({
      extensions: { code: "accounts.errors.invalid-phone" },
    });
    expect(fromJanus(new UserInactiveError("gone"))).toMatchObject({
      extensions: { code: "accounts.errors.suspended" },
    });
  });

  test("a store that cannot answer, and anything else, is rethrown as it is", () => {
    const store = new StoreFailure("down");
    expect(fromJanus(store)).toBe(store);
    const other = new Error("boom");
    expect(fromJanus(other)).toBe(other);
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

describe("fromCredentials", () => {
  test("maps janus's refusals, rethrows a store failure and anything else", () => {
    expect(
      fromCredentials(new CredentialError("PASSWORD_TOO_SHORT", "short")),
    ).toMatchObject({
      extensions: { code: "accounts.errors.password-too-short" },
    });
    expect(
      fromCredentials(new CredentialError("CREDENTIALS_INVALID", "no")),
    ).toMatchObject({
      extensions: { code: "accounts.errors.credentials-invalid" },
    });
    expect(
      fromCredentials(
        new CredentialError("CREDENTIALS_INVALID", "slow down", {
          retryAfter: 30,
        }),
      ),
    ).toMatchObject({
      extensions: { code: "throttle.errors.too-many" },
    });
    expect(
      fromCredentials(new TokenError("TOKEN_SPENT", "spent")),
    ).toMatchObject({ extensions: { code: "accounts.errors.link-invalid" } });
    expect(
      fromCredentials(new MailThrottledError("too many", { retryAfter: 90 })),
    ).toMatchObject({ extensions: { code: "throttle.errors.too-many" } });
    expect(fromCredentials(new UserInactiveError("gone"))).toMatchObject({
      extensions: { code: "accounts.errors.suspended" },
    });
    const store = new StoreFailure("down");
    expect(fromCredentials(store)).toBe(store);
  });
});
