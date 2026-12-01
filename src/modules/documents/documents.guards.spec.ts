import { describe, expect, test } from "bun:test";
import type { Throttle } from "@/throttle";
import { throttleReceiptCheck } from "./documents.guards";

const throttle = (allowed: boolean) => {
  const taken: string[] = [];
  const port = {
    take: async (scope: string, key: string) => {
      taken.push(`${scope}:${key}`);
      return { allowed, retryAfter: 42 };
    },
  } as unknown as Throttle;
  return { port, taken };
};

describe("throttleReceiptCheck", () => {
  test("counts the client address on the receipt-check scope", async () => {
    const { port, taken } = throttle(true);
    await throttleReceiptCheck({ throttle: port, ip: "203.0.113.7" });
    expect(taken).toEqual(["receipt-check:203.0.113.7"]);
  });

  test("refuses with too-many past the limit", async () => {
    const { port } = throttle(false);
    const error = await throttleReceiptCheck({
      throttle: port,
      ip: "203.0.113.7",
    }).catch((caught) => caught);
    expect(error.extensions.code).toBe("throttle.errors.too-many");
  });
});
