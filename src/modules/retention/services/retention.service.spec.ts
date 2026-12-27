import { describe, expect, test } from "bun:test";
import { retentionJob } from "../retention.rules";
import { RetentionService, type RetentionSweeps } from "./retention.service";

function sweeps(over: Partial<Record<string, () => Promise<number>>> = {}) {
  const calls: string[] = [];
  const lines: string[] = [];
  const make = (name: string) => async (_limit?: number) => {
    calls.push(name);
    return over[name]?.() ?? 3;
  };
  const value = {
    listings: {
      remind: make("expiry-reminder"),
      expire: make("expiry"),
      flagUnclaimedIds: make("id-unclaimed"),
      purgeEnded: make("id-data"),
    },
    claims: {
      sweepSelfies: make("selfies"),
      revertStaleAccepts: make("accepts"),
    },
    handovers: { settleConfirmed: make("settle") },
    logos: { sweepOrphans: make("logos") },
    register: { proposeDestructions: make("destruction") },
    conversations: { purge: make("chats") },
    trust: { refreshStale: make("trust") },
    embeddings: { sweep: make("embeddings") },
    log: (line: string) => lines.push(line),
  } satisfies RetentionSweeps;
  return { value, calls, lines };
}

describe("run", () => {
  test("every job runs its own sweep and logs its count", async () => {
    const { value, calls, lines } = sweeps();
    const retention = new RetentionService(value);
    for (const job of retentionJob.options) {
      expect(await retention.run(job)).toBe(3);
    }
    expect(calls).toEqual([...retentionJob.options]);
    expect(lines).toContain("rouvix-api: retention expiry: 3");
    expect(lines).toHaveLength(retentionJob.options.length);
  });

  test("a failing sweep is logged and thrown, so the queue tries again", async () => {
    const { value, lines } = sweeps({
      chats: async () => {
        throw new Error("mongo down");
      },
    });
    await expect(new RetentionService(value).run("chats")).rejects.toThrow(
      "mongo down",
    );
    expect(lines).toEqual(["rouvix-api: retention chats failed: mongo down"]);
  });
});
