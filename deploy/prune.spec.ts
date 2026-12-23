import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  data,
  dumpOf,
  epoch,
  object,
  prune,
  stored,
  useHarness,
} from "./backup-harness";

// backup-prune: the retention of dumps and of mirrored media.

useHarness();

describe("backup-prune, the dumps", () => {
  test("removes dumps taken 14 days ago or more, here and in the target", async () => {
    for (const days of [20, 14, 13]) {
      await writeFile(join(data, dumpOf(days)), "x");
      await object(`target/bk/mongo/${dumpOf(days)}`);
    }
    expect((await prune()).code).toBe(0);
    expect(readdirSync(data).filter((n) => n.startsWith("mongo-"))).toEqual([
      dumpOf(13),
    ]);
    expect(stored(`target/bk/mongo/${dumpOf(20)}`)).toBe(false);
    expect(stored(`target/bk/mongo/${dumpOf(14)}`)).toBe(false);
    expect(stored(`target/bk/mongo/${dumpOf(13)}`)).toBe(true);
  });

  test("removes even the newest once it is too old", async () => {
    await writeFile(join(data, dumpOf(30)), "x");
    await prune();
    expect(readdirSync(data).some((n) => n.startsWith("mongo-"))).toBe(false);
  });
});

describe("backup-prune, the media", () => {
  const gone = () => readFile(join(data, "media-gone"), "utf8");

  test("keeps a deleted file for the retention, then removes it", async () => {
    await object("local/rouvix-media/listing/kept");
    await object("target/bk/media/listing/kept");
    await object("target/bk/media/listing/a photo");
    const before = epoch(1);
    await writeFile(join(data, "media-listed"), `${before}\n`);

    expect((await prune()).code).toBe(0);
    expect(stored("target/bk/media/listing/a photo")).toBe(true);
    // Counted from the last comparison, when it may still have been there.
    expect(await gone()).toBe(`${before} listing/a photo\n`);

    await writeFile(join(data, "media-gone"), `${epoch(14)} listing/a photo\n`);
    expect((await prune()).code).toBe(0);
    expect(stored("target/bk/media/listing/a photo")).toBe(false);
    expect(stored("target/bk/media/listing/kept")).toBe(true);
    expect(await gone()).toBe("");
  });

  test("keeps the first date across runs and forgets a file that came back", async () => {
    await object("target/bk/media/a");
    await object("target/bk/media/b");
    await object("local/rouvix-media/b");
    const first = epoch(5);
    await writeFile(join(data, "media-gone"), `${first} a\n${first} b\n`);
    await prune();
    expect(await gone()).toBe(`${first} a\n`);
  });

  test("empty buckets, with no dump and no media yet, are not a failure", async () => {
    expect((await prune()).code).toBe(0);
  });

  test("a live bucket that cannot be listed removes nothing", async () => {
    await object("target/bk/media/a");
    await writeFile(join(data, "media-gone"), `${epoch(30)} a\n`);
    expect((await prune({ LIST_FAIL: "1" })).code).toBe(1);
    expect(stored("target/bk/media/a")).toBe(true);
  });

  test.each(["", "0", "two"])("refuses a retention of '%s'", async (days) => {
    await writeFile(join(data, dumpOf(1)), "x");
    const result = await prune({ BACKUP_RETENTION_DAYS: days });
    // Empty means unset: the default applies.
    expect(result.code).toBe(days === "" ? 0 : 1);
    expect(readdirSync(data)).toContain(dumpOf(1));
  });
});
