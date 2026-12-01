import { describe, expect, test } from "bun:test";
import type { Throttle } from "@/throttle";
import {
  throttleMessageWrite,
  throttleReportWrite,
} from "./conversations.guards";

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

describe("throttleMessageWrite", () => {
  test("counts the account on the message-write scope", async () => {
    const { port, taken } = throttle(true);
    await throttleMessageWrite({ throttle: port }, "acc-1");
    expect(taken).toEqual(["message-write:acc-1"]);
  });

  test("refuses with too-many past the limit", async () => {
    const { port } = throttle(false);
    const error = await throttleMessageWrite({ throttle: port }, "acc-1").catch(
      (caught) => caught,
    );
    expect(error.extensions.code).toBe("throttle.errors.too-many");
  });
});

describe("throttleReportWrite", () => {
  test("counts the account on the report-write scope", async () => {
    const { port, taken } = throttle(true);
    await throttleReportWrite({ throttle: port }, "acc-1");
    expect(taken).toEqual(["report-write:acc-1"]);
  });

  test("refuses with too-many past the limit", async () => {
    const { port } = throttle(false);
    const error = await throttleReportWrite({ throttle: port }, "acc-1").catch(
      (caught) => caught,
    );
    expect(error.extensions.code).toBe("throttle.errors.too-many");
  });
});
