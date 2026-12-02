import { describe, expect, test } from "bun:test";
import type { Throttle } from "@/throttle";
import { throttleCodeReissue } from "./handovers.guards";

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

describe("throttleCodeReissue", () => {
  test("counts the account on the handover-write scope", async () => {
    const { port, taken } = throttle(true);
    await throttleCodeReissue({ throttle: port }, "acc-1");
    expect(taken).toEqual(["handover-write:acc-1"]);
  });

  test("refuses with too-many past the limit", async () => {
    const { port } = throttle(false);
    const error = await throttleCodeReissue({ throttle: port }, "acc-1").catch(
      (caught) => caught,
    );
    expect(error.extensions.code).toBe("throttle.errors.too-many");
  });
});
