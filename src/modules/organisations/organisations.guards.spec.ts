import { describe, expect, test } from "bun:test";
import type { Throttle } from "@/throttle";
import { throttleOrganisation } from "./organisations.guards";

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

describe("throttleOrganisation", () => {
  test("counts the account on the scope it is given", async () => {
    const { port, taken } = throttle(true);
    await throttleOrganisation({ throttle: port }, "organisation-write", "a1");
    await throttleOrganisation({ throttle: port }, "verification-write", "a1");
    await throttleOrganisation({ throttle: port }, "invitation-write", "a1");
    expect(taken).toEqual([
      "organisation-write:a1",
      "verification-write:a1",
      "invitation-write:a1",
    ]);
  });

  test("refuses with too-many past the limit", async () => {
    const { port } = throttle(false);
    const error = await throttleOrganisation(
      { throttle: port },
      "verification-write",
      "a1",
    ).catch((caught) => caught);
    expect(error.extensions.code).toBe("throttle.errors.too-many");
  });
});
