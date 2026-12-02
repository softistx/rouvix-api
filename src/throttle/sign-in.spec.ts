import { describe, expect, test } from "bun:test";
import { refusal } from "~/refusals";
import {
  emailKey,
  phoneKey,
  throttleCredentials,
  throttleReset,
  throttleSignInConfirm,
  throttleSignInRequest,
  throttleSignUp,
  throttleToken,
} from "./sign-in";
import type { Throttle } from "./throttle";

const recording = (refuse?: string) => {
  const taken: [string, string][] = [];
  const throttle: Throttle = {
    take: async (scope, key) => {
      taken.push([scope, key]);
      return scope === refuse
        ? { allowed: false, retryAfter: 61 }
        : { allowed: true, retryAfter: 0 };
    },
  };
  return { taken, throttle };
};

describe("phoneKey", () => {
  test("is a hash: stable, the same for one number, none of its digits", () => {
    expect(phoneKey("+237600000001")).toBe(phoneKey("+237600000001"));
    expect(phoneKey("+237600000001")).not.toBe(phoneKey("+237600000002"));
    expect(phoneKey("+237600000001")).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("throttleSignInRequest", () => {
  test("counts the address, then the number", async () => {
    const { taken, throttle } = recording();
    await throttleSignInRequest(
      { ip: "203.0.113.7", throttle },
      "+237600000001",
    );
    expect(taken).toEqual([
      ["sign-in-client", "203.0.113.7"],
      ["sign-in-phone", phoneKey("+237600000001")],
    ]);
  });

  test("a spent address stops before the number is counted", async () => {
    const { taken, throttle } = recording("sign-in-client");
    const error = await refusal(
      throttleSignInRequest({ ip: "203.0.113.7", throttle }, "+237600000001"),
    );
    expect(error.extensions["code"]).toBe("throttle.errors.too-many");
    expect(error.extensions["params"]).toEqual({ retryAfter: 61, minutes: 2 });
    expect(taken).toHaveLength(1);
  });

  test("a spent number is the same 429", async () => {
    const { throttle } = recording("sign-in-phone");
    const error = await refusal(
      throttleSignInRequest({ ip: "203.0.113.7", throttle }, "+237600000001"),
    );
    expect(error.extensions["http"]).toEqual({ status: 429 });
  });

  test("an IPv6 address counts by its /64, none as unknown", async () => {
    const v6 = recording();
    await throttleSignInRequest(
      { ip: "2001:db8:0:1:aaaa:bbbb:cccc:dddd", throttle: v6.throttle },
      "+237600000001",
    );
    expect(v6.taken[0]).toEqual(["sign-in-client", "2001:db8:0:1::/64"]);
    const none = recording();
    await throttleSignInRequest(
      { ip: undefined, throttle: none.throttle },
      "+237600000001",
    );
    expect(none.taken[0]).toEqual(["sign-in-client", "unknown"]);
  });
});

describe("throttleSignInConfirm", () => {
  test("counts the address's codes tried, then the number's", async () => {
    const ok = recording();
    await throttleSignInConfirm(
      { ip: "203.0.113.7", throttle: ok.throttle },
      "+237600000001",
    );
    expect(ok.taken).toEqual([
      ["sign-in-confirm", "203.0.113.7"],
      ["sign-in-confirm-phone", phoneKey("+237600000001")],
    ]);
  });

  test("a spent address or a spent number is the same 429", async () => {
    for (const scope of ["sign-in-confirm", "sign-in-confirm-phone"]) {
      const error = await refusal(
        throttleSignInConfirm(
          { ip: "203.0.113.7", throttle: recording(scope).throttle },
          "+237600000001",
        ),
      );
      expect(error.extensions["code"]).toBe("throttle.errors.too-many");
    }
  });
});

describe("emailKey", () => {
  test("is a hash of the lower-cased address, none of its letters", () => {
    expect(emailKey("Ada@Rouvix.test")).toBe(emailKey(" ada@rouvix.test "));
    expect(emailKey("ada@rouvix.test")).not.toBe(emailKey("bob@rouvix.test"));
    expect(emailKey("ada@rouvix.test")).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("throttleCredentials", () => {
  test("counts the address, then the e-mail address", async () => {
    const { taken, throttle } = recording();
    await throttleCredentials(
      { ip: "203.0.113.7", throttle },
      "ada@rouvix.test",
    );
    expect(taken).toEqual([
      ["credentials-client", "203.0.113.7"],
      ["credentials-email", emailKey("ada@rouvix.test")],
    ]);
  });

  test("a spent address or a spent e-mail address is the same 429", async () => {
    for (const scope of ["credentials-client", "credentials-email"]) {
      const error = await refusal(
        throttleCredentials(
          { ip: "203.0.113.7", throttle: recording(scope).throttle },
          "ada@rouvix.test",
        ),
      );
      expect(error.extensions["code"]).toBe("throttle.errors.too-many");
    }
  });
});

describe("throttleSignUp and throttleReset", () => {
  test("count scopes of their own, never the sign-in's", async () => {
    for (const [take, client, email] of [
      [throttleSignUp, "sign-up-client", "sign-up-email"],
      [throttleReset, "reset-client", "reset-email"],
    ] as const) {
      const { taken, throttle } = recording();
      await take({ ip: "203.0.113.7", throttle }, "ada@rouvix.test");
      expect(taken).toEqual([
        [client, "203.0.113.7"],
        [email, emailKey("ada@rouvix.test")],
      ]);
      // A spent sign-in budget does not stop them.
      const spent = recording("credentials-email");
      await take({ ip: "203.0.113.7", throttle: spent.throttle }, "ada@x.test");
    }
  });
});

describe("throttleToken", () => {
  test("counts the address and refuses a spent one", async () => {
    const ok = recording();
    await throttleToken({ ip: "203.0.113.7", throttle: ok.throttle });
    expect(ok.taken).toEqual([["token-client", "203.0.113.7"]]);
    const error = await refusal(
      throttleToken({
        ip: "203.0.113.7",
        throttle: recording("token-client").throttle,
      }),
    );
    expect(error.extensions["code"]).toBe("throttle.errors.too-many");
  });
});
