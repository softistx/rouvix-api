import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  calls,
  data,
  dump,
  dumpOf,
  object,
  root,
  run,
  secrets,
  sh,
  tmp,
  useHarness,
} from "./backup-harness";
import { restoreScript } from "./restore-script";

// backup-run and the restore script.

useHarness();

describe("backup-run", () => {
  test("dumps, uploads, mirrors the media and records the success", async () => {
    expect((await run()).code).toBe(0);
    const log = await calls();
    expect(log).toContain("mc cp --quiet");
    expect(log).toContain(
      "mc mirror --quiet --overwrite local/rouvix-media target/bk/media",
    );
    expect(existsSync(join(data, "last-success"))).toBe(true);
    expect(
      readdirSync(data).filter((n) => /^mongo-\d{8}T\d{6}Z\.archive/.test(n)),
    ).toHaveLength(1);
  });

  test("no secret reaches a command line, and the config file is 0600", async () => {
    await run();
    const log = await calls();
    for (const secret of secrets) expect(log).not.toContain(secret);
    expect(await readFile(join(root, "conf"), "utf8")).toContain("pw0rd");
    expect(await readFile(join(root, "mode"), "utf8")).toStartWith(
      "-rw-------",
    );
    expect(readdirSync(tmp)).toEqual([]);
  });

  test.each(["DUMP_FAIL", "MC_FAIL", "LIST_FAIL"])(
    "%s fails the run and records no success",
    async (name) => {
      const result = await run({ [name]: "1" });
      expect(result.code).not.toBe(0);
      expect(result.err).toContain("backup: FAILED");
      expect(existsSync(join(data, "last-success"))).toBe(false);
      expect(readdirSync(data).some((n) => n.endsWith(".part"))).toBe(false);
      expect(readdirSync(tmp)).toEqual([]);
    },
  );

  test("applies the retention even when the dump fails", async () => {
    await writeFile(join(data, dumpOf(20)), "x");
    await run({ DUMP_FAIL: "1" });
    expect(readdirSync(data)).not.toContain(dumpOf(20));
  });
});

describe("the restore script", () => {
  const restore = async (extra: Record<string, string> = {}) => {
    await writeFile(join(data, dump), "x");
    return sh(["-c", restoreScript], {
      DATABASE: "rouvix",
      INTO: "rouvix_scratch_1",
      DUMP: "latest",
      ...extra,
    });
  };

  test("renames into the scratch database and drops nothing", async () => {
    expect((await restore()).code).toBe(0);
    const log = await calls();
    expect(log).toContain("--nsTo=rouvix_scratch_1.*");
    expect(log).not.toContain("--drop");
    expect(log).not.toContain("mc mirror");
    for (const secret of secrets) expect(log).not.toContain(secret);
    expect(readdirSync(tmp)).toEqual([]);
  });

  test("live drops what it replaces and copies the media back with the app's key", async () => {
    const result = await restore({
      INTO: "rouvix",
      LIVE: "1",
      MEDIA: "1",
      RESTORE_S3_ACCESS_KEY: "app",
      RESTORE_S3_SECRET_KEY: "app-secret",
    });
    expect(result.code).toBe(0);
    const log = await calls();
    expect(log).toContain("--drop");
    expect(log).toContain(
      "mc mirror --quiet --overwrite target/bk/media live/rouvix-media",
    );
    for (const secret of secrets) expect(log).not.toContain(secret);
  });

  test("fetches the newest dump from the target when the volume is lost", async () => {
    await object(`target/bk/mongo/${dumpOf(2)}`);
    await object(`target/bk/mongo/${dumpOf(1)}`);
    await sh(["-c", restoreScript], {
      DATABASE: "rouvix",
      INTO: "rouvix_scratch_1",
      DUMP: "latest",
      FROM_TARGET: "1",
    });
    expect(await calls()).toContain(
      `mc cp --quiet target/bk/mongo/${dumpOf(1)}`,
    );
  });
});
