import { describe, expect, test } from "bun:test";
import type { Context } from "@/http/context";
import { conversationOf, conversationsOf } from "./support";

const viewer = { id: "a1", suspendedAt: null };

function context(found: unknown) {
  const calls: string[] = [];
  const ctx = {
    viewer,
    services: {
      claims: { healChats: async () => void calls.push("heal") },
      conversations: {
        find: async () => found,
        mine: async () => [],
      },
    },
  } as unknown as Context;
  return { ctx, calls };
}

describe("conversationOf and conversationsOf", () => {
  test("a lookup miss refuses without healing", async () => {
    const { ctx, calls } = context(undefined);
    await expect(conversationOf(ctx, "x")).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  test("the list heals first", async () => {
    const { ctx, calls } = context(undefined);
    await conversationsOf(ctx);
    expect(calls).toEqual(["heal"]);
  });
});
