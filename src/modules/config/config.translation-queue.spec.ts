import { describe, expect, test } from "bun:test";
import { labelQueue, labelTranslation } from "./config.translation-queue";

const translator = {
  estimate: () => 1,
  translate: async () => ({ text: "a", tokens: 1 }),
};
const job = { kind: "category", id: "PHONE", source: "FR" } as const;
const now = () => new Date();

function fakeQueue(error?: Error) {
  const added: unknown[] = [];
  return {
    added,
    queue: {
      add: async (data: unknown, options: unknown) => {
        if (error) throw error;
        added.push([data, options]);
        return "1";
      },
      work: () => {
        throw new Error("not here");
      },
    } as never,
  };
}

describe("labelTranslation", () => {
  test("queues one debounced job per row", async () => {
    const { added, queue } = fakeQueue();
    const translation = labelTranslation({
      translator,
      queue,
      monthlyCap: 10,
      now,
    });
    translation.request(job);
    await translation.settled();
    expect(translation.available).toBe(true);
    expect(added).toEqual([
      [job, { debounce: { key: "category:PHONE", wait: "5s" } }],
    ]);
  });

  test("off without a translator: nothing is queued", async () => {
    const { added, queue } = fakeQueue();
    const translation = labelTranslation({
      translator: undefined,
      queue,
      monthlyCap: 10,
      now,
    });
    translation.request(job);
    await translation.settled();
    expect(translation.available).toBe(false);
    expect(added).toEqual([]);
  });

  test("a queue that is down is logged, never thrown", async () => {
    const lines: string[] = [];
    const { queue } = fakeQueue(new Error("redis down"));
    const translation = labelTranslation(
      { translator, queue, monthlyCap: 10, now },
      (line) => lines.push(line),
    );
    translation.request(job);
    await translation.settled();
    expect(lines.join()).toContain("queueing a label translation");
  });

  test("the job's schema refuses an unknown kind", () => {
    expect(labelQueue.schema.safeParse({ ...job, kind: "x" }).success).toBe(
      false,
    );
  });
});
