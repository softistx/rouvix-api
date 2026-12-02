import { describe, expect, test } from "bun:test";
import { GuardError } from "@softistx/redis";
import { limits, redisThrottle } from "./redis-throttle";
import type { ThrottleScope } from "./throttle";

// Every scope counted by the same `consume`.
const everyScope = (consume: (...args: unknown[]) => Promise<never>) => ({
  "visitor-read": { consume },
  "sign-in-phone": { consume },
  "sign-in-client": { consume },
  "sign-in-confirm": { consume },
  "sign-in-confirm-phone": { consume },
  "credentials-client": { consume },
  "credentials-email": { consume },
  "sign-up-client": { consume },
  "sign-up-email": { consume },
  "reset-client": { consume },
  "reset-email": { consume },
  "token-client": { consume },
  "alert-write": { consume },
  "claim-write": { consume },
  "message-write": { consume },
  "report-write": { consume },
  "handover-write": { consume },
  "organisation-write": { consume },
  "verification-write": { consume },
  "receipt-check": { consume },
});

const verdictOf = (
  result: object | Error,
  scope: ThrottleScope = "visitor-read",
) =>
  redisThrottle(
    everyScope(async () => {
      if (result instanceof Error) throw result;
      return result as never;
    }),
  ).take(scope, "203.0.113.7");

const spent = {
  allowed: false,
  limit: 40,
  remaining: 0,
  resetAfter: 5_000,
  retryAfter: 1_200,
};

describe("redisThrottle", () => {
  test("counts the key it is given, once, with a deadline", async () => {
    const calls: unknown[][] = [];
    await redisThrottle(
      everyScope(async (...args: unknown[]) => {
        calls.push(args);
        return { ...spent, allowed: true, retryAfter: 0 } as never;
      }),
    ).take("visitor-read", "203.0.113.7");
    expect(calls).toEqual([[{ key: "203.0.113.7" }, 1, { timeoutMs: 200 }]]);
  });

  test("an allowed call is allowed", async () => {
    expect(await verdictOf({ ...spent, allowed: true, retryAfter: 0 })).toEqual(
      {
        allowed: true,
        retryAfter: 0,
      },
    );
  });

  test("a spent budget is refused with the wait in whole seconds, rounded up", async () => {
    expect(await verdictOf(spent)).toEqual({ allowed: false, retryAfter: 2 });
  });

  test("Redis down, slow or failing lets the read through (fail open)", async () => {
    for (const error of [
      new GuardError("TIMEOUT", "visitor-read", "no answer"),
      new Error("connection closed"),
    ]) {
      expect(await verdictOf(error)).toEqual({ allowed: true, retryAfter: 0 });
    }
  });
});

describe("when it fails open", () => {
  test("logs once a minute, never the key", async () => {
    const lines: string[] = [];
    let clock = 0;
    const throttle = redisThrottle(
      everyScope(async () => {
        throw new Error("down");
      }),
      { log: (line) => lines.push(line), now: () => clock },
    );
    for (const at of [0, 10_000, 59_999, 60_000]) {
      clock = at;
      await throttle.take("visitor-read", "203.0.113.7");
    }
    expect(lines).toEqual([
      "throttle open: visitor-read not counted (Error)",
      "throttle open: visitor-read not counted (Error)",
    ]);
  });
});

describe("the visitor read limit", () => {
  test("120 a minute per address, 40 at once", () => {
    expect(limits["visitor-read"]).toMatchObject({
      name: "visitor-read",
      limit: 120,
      per: 60_000,
      burst: 40,
    });
    expect(limits["visitor-read"].key({ key: "a" })).toBe("a");
  });
});

describe("the sign-in limits", () => {
  test("a code asked for a number: 6 an hour, 3 at once; by an address: 20 an hour, 8 at once", () => {
    expect(limits["sign-in-phone"]).toMatchObject({
      limit: 6,
      per: 3_600_000,
      burst: 3,
    });
    expect(limits["sign-in-client"]).toMatchObject({
      limit: 20,
      per: 3_600_000,
      burst: 8,
    });
    expect(limits["sign-in-confirm"]).toMatchObject({
      limit: 60,
      per: 900_000,
      burst: 20,
    });
    expect(limits["sign-in-confirm-phone"]).toMatchObject({
      limit: 30,
      per: 900_000,
      burst: 10,
    });
    expect(limits["credentials-client"]).toMatchObject({
      limit: 30,
      per: 900_000,
      burst: 10,
    });
    expect(limits["credentials-email"]).toMatchObject({
      limit: 10,
      per: 900_000,
      burst: 5,
    });
    for (const scope of ["sign-up-email", "reset-email"] as const) {
      expect(limits[scope]).toMatchObject({ limit: 5, per: 900_000, burst: 3 });
    }
    for (const scope of ["sign-up-client", "reset-client"] as const) {
      expect(limits[scope]).toMatchObject({
        limit: 30,
        per: 900_000,
        burst: 10,
      });
    }
    expect(limits["token-client"]).toMatchObject({
      limit: 30,
      per: 900_000,
      burst: 10,
    });
    expect(limits["alert-write"]).toMatchObject({
      limit: 20,
      per: 86_400_000,
      burst: 10,
    });
    expect(limits["claim-write"]).toMatchObject({
      limit: 15,
      per: 86_400_000,
      burst: 6,
    });
    expect(limits["message-write"]).toMatchObject({
      limit: 120,
      per: 3_600_000,
      burst: 15,
    });
    expect(limits["report-write"]).toMatchObject({
      limit: 30,
      per: 86_400_000,
      burst: 10,
    });
    expect(limits["handover-write"]).toMatchObject({
      limit: 10,
      per: 86_400_000,
      burst: 5,
    });
    expect(limits["organisation-write"]).toMatchObject({
      limit: 5,
      per: 86_400_000,
      burst: 3,
    });
    expect(limits["verification-write"]).toMatchObject({
      limit: 5,
      per: 86_400_000,
      burst: 3,
    });
    expect(limits["receipt-check"]).toMatchObject({
      limit: 30,
      per: 900_000,
      burst: 10,
    });
  });

  test("a counter that fails or times out refuses the call (fail closed), the wait given", async () => {
    for (const scope of [
      "sign-in-phone",
      "sign-in-client",
      "sign-in-confirm",
      "sign-in-confirm-phone",
      "credentials-client",
      "credentials-email",
      "sign-up-client",
      "sign-up-email",
      "reset-client",
      "reset-email",
      "token-client",
      "alert-write",
      "claim-write",
      "message-write",
      "report-write",
      "handover-write",
      "organisation-write",
      "verification-write",
      "receipt-check",
    ] as const) {
      for (const error of [
        new GuardError("TIMEOUT", scope, "no answer"),
        new Error("connection closed"),
      ]) {
        expect(await verdictOf(error, scope)).toEqual({
          allowed: false,
          retryAfter: 30,
        });
      }
    }
  });

  test("logs the outage once a minute as closed, never the key", async () => {
    const lines: string[] = [];
    const throttle = redisThrottle(
      everyScope(async () => {
        throw new Error("down");
      }),
      { log: (line) => lines.push(line) },
    );
    await throttle.take("sign-in-phone", "a-phone-hash");
    expect(lines).toEqual([
      "throttle closed: sign-in-phone not counted (Error)",
    ]);
  });
});
