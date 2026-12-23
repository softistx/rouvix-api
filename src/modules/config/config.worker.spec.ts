import { describe, expect, test } from "bun:test";
import { mongo } from "@/config/db";
import { labelTranslation } from "./config.translation-queue";
import { startLabelWorker } from "./config.worker";

const translator = {
  estimate: () => 1,
  translate: async () => ({ text: "a", tokens: 1 }),
};
const now = () => new Date();

describe("startLabelWorker", () => {
  test("starts nothing while the translation is off", () => {
    const off = labelTranslation({
      translator: undefined,
      queue: undefined,
      monthlyCap: 10,
      now,
    });
    expect(startLabelWorker(mongo, off)).toBeUndefined();
  });

  test("works the queue with the translation on", () => {
    let started = 0;
    const on = labelTranslation({
      translator,
      queue: {
        add: async () => "1",
        work: () => {
          started += 1;
          return { on: () => {} };
        },
      } as never,
      monthlyCap: 10,
      now,
    });
    expect(startLabelWorker(mongo, on)).toBeDefined();
    expect(started).toBe(1);
  });
});
