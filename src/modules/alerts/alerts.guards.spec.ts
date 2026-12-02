import { describe, expect, test } from "bun:test";
import type { Throttle } from "@/throttle";
import { throttleAlertWrite } from "./alerts.guards";

const verdict = (allowed: boolean): Throttle => ({
  take: async () => ({ allowed, retryAfter: 3_000 }),
});

describe("throttleAlertWrite", () => {
  test("counts the account in the alert-write scope", async () => {
    const taken: [string, string][] = [];
    await throttleAlertWrite(
      {
        throttle: {
          take: async (scope, key) => {
            taken.push([scope, key]);
            return { allowed: true, retryAfter: 0 };
          },
        },
      },
      "acc-1",
    );
    expect(taken).toEqual([["alert-write", "acc-1"]]);
  });

  test("a spent budget is alerts.errors.too-many-alerts with the wait", async () => {
    const error = await throttleAlertWrite(
      { throttle: verdict(false) },
      "acc-1",
    ).catch((caught) => caught);
    expect(error.extensions.code).toBe("alerts.errors.too-many-alerts");
    expect(error.extensions.params).toEqual({ retryAfter: 3_000, minutes: 50 });
  });
});
