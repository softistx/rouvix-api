import { describe, expect, test } from "bun:test";
import { refusal } from "~/refusals";
import { requireReporter } from "./moderation.guards";

const viewer = (suspendedAt: Date | null = null) =>
  ({
    id: "01933333-3333-7333-8333-333333333333",
    type: "user",
    suspendedAt,
  }) as never;

const throttle = (allowed: boolean) => {
  const calls: unknown[] = [];
  return {
    calls,
    port: {
      hit: async (...args: unknown[]) => {
        calls.push(args);
        return allowed
          ? { allowed: true }
          : { allowed: false, retryAfterMs: 1000 };
      },
    } as never,
  };
};

describe("requireReporter", () => {
  test("a visitor and a suspended account are refused before any budget is spent", async () => {
    const budget = throttle(true);
    const visitor = await refusal(
      requireReporter({ viewer: null, throttle: budget.port }),
    );
    expect(visitor.extensions["code"]).toBe("auth.errors.unauthenticated");
    const suspended = await refusal(
      requireReporter({ viewer: viewer(new Date()), throttle: budget.port }),
    );
    expect(suspended.extensions["code"]).toBeDefined();
    expect(budget.calls).toEqual([]);
  });
});
