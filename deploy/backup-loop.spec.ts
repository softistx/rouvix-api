import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { calls, data, day, loop, useHarness } from "./backup-harness";

// backup-loop's schedule and retries, on a fake clock.
useHarness();

describe("backup-loop", () => {
  const start = day + 3600;
  const first = day + 3 * 3600;
  const next = first + 86_400;
  const until = next + 1;

  test("retries after 10 minutes and stops at the first success", async () => {
    const result = await loop({ start, until, results: "1 1 0" });
    expect(result.runs).toEqual([first, first + 600, first + 1200, next]);
    expect(result.err).toContain("backup: FAILED (exit 1)");
    expect(result.out).toContain("backup: retry 2 of 3");
    expect(result.out).not.toContain("retry 3 of 3");
  });

  test("gives up after 3 retries and keeps the next daily run", async () => {
    const result = await loop({ start, until, results: "1 1 1 1" });
    expect(result.runs).toEqual([
      first,
      first + 600,
      first + 1200,
      first + 1800,
      next,
    ]);
  });

  test("the next day has 3 retries of its own", async () => {
    const result = await loop({
      start,
      until: next + 1801,
      results: "1 1 1 1 1 1 1 1",
    });
    expect(result.runs.slice(4)).toEqual([
      next,
      next + 600,
      next + 1200,
      next + 1800,
    ]);
  });

  test("slow failures neither shift nor skip the next daily run", async () => {
    // Each run hangs for 6 h: the third ends after 18 h, the fourth after 24 h.
    const result = await loop({
      start,
      until,
      results: "124 124 124 124",
      takes: 21_600,
    });
    expect(result.runs.slice(0, 4)).toEqual(
      [0, 1, 2, 3].map((n) => first + n * 22_200),
    );
    expect((await calls()).match(/timeout -k 60 \d+s/g)?.at(3)).toBe(
      `timeout -k 60 ${86_400 - 3 * 22_200}s`,
    );
  });

  test("makes no retry that would reach the next daily run", async () => {
    const result = await loop({
      start,
      until,
      results: "1 1",
      env: { BACKUP_RETRY_DELAY: "86400" },
    });
    expect(result.runs).toEqual([first, next]);
  });

  test("seeds last-success in the backup folder and clears leftovers", async () => {
    await writeFile(join(data, "x.part"), "x");
    await loop({ start, until: first + 1, results: "" });
    expect(await readFile(join(data, "last-success"), "utf8")).toBe(
      `${start}\n`,
    );
    expect(existsSync(join(data, "x.part"))).toBe(false);
  });
});
