#!/usr/bin/env bun
/**
 * Restores a dump of the `backup` service. By default into a new scratch database
 * (`rouvix_scratch_<time>`), which touches nothing live. With --live it replaces
 * the live database's collections (drops those in the dump): stop `api`
 * first.
 *
 *   bun deploy/restore.ts [--env deploy/.env] [--file mongo-<ts>.archive.gz]
 *                         [--from-target] [--live [--media]]
 *
 *   --file         a dump (default: the newest)
 *   --from-target  fetch it from the backup bucket first (the volume is lost)
 *   --live         restore into the live database
 *   --media        with --live, also copy the media back into the live bucket,
 *                  files erased since the last backups included
 */

import { restoreScript } from "./restore-script";
import { dumpName, fail, loadStack, parseArgs, timestamp } from "./stack";

const options = () => {
  try {
    const found = parseArgs(
      Bun.argv.slice(2),
      ["--from-target", "--live", "--media"],
      ["--env", "--file"],
    );
    return { found, dump: dumpName(found.get("--file") ?? "latest") };
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
};
const { found, dump } = options();
const live = found.has("--live");
if (found.has("--media") && !live)
  fail("--media writes the live bucket: it needs --live");

const stack = await loadStack(found.get("--env") ?? `${import.meta.dir}/.env`);
const key = (name: string) =>
  stack.values[name] || fail(`${name} is missing from the env file`);
// Passed by name, never on a command line.
const secrets: Record<string, string> = found.has("--media")
  ? {
      RESTORE_S3_ACCESS_KEY: key("S3_ACCESS_KEY"),
      RESTORE_S3_SECRET_KEY: key("S3_SECRET_KEY"),
    }
  : {};
const into = live
  ? stack.database
  : `${stack.database}_scratch_${timestamp(new Date())}`;
console.log(
  live
    ? `restore target: the LIVE database ${into}`
    : `restore target: scratch database ${into} (the live one is untouched; drop it when done)`,
);
await stack.run(
  {
    DATABASE: stack.database,
    INTO: into,
    DUMP: dump,
    LIVE: live ? "1" : "",
    FROM_TARGET: found.has("--from-target") ? "1" : "",
    MEDIA: found.has("--media") ? "1" : "",
  },
  restoreScript,
  secrets,
);
