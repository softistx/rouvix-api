import { afterEach, beforeEach } from "bun:test";
import { chmodSync, existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// The harness of backup.spec.ts, backup-loop.spec.ts and prune.spec.ts: the
// container's scripts with stubs of mc, mongodump and mongorestore first in
// PATH. Each stub appends its arguments to calls.log, so the specs also
// check what reaches a command line.
export const scripts = join(import.meta.dir, "backup");
// The mongo image runs dash.
export const shell = Bun.which("dash") ?? "sh";
export let root: string;
export let data: string;
export let bin: string;
export let tmp: string;

export const stub = async (name: string, body = "") => {
  const path = join(bin, name);
  await writeFile(
    path,
    `#!/bin/sh\necho "${name} $*" >> "${root}/calls.log"\n${body}\n`,
  );
  chmodSync(path, 0o755);
};

const setUp = async () => {
  root = await mkdtemp(join(tmpdir(), "backup-"));
  data = join(root, "data");
  bin = join(root, "bin");
  tmp = join(root, "tmp");
  for (const dir of [data, bin, tmp]) await mkdir(dir);
  // As in the real store, a bucket exists even when it is empty.
  for (const bucket of ["local/rouvix-media", "target/bk"])
    await mkdir(join(root, "s3", bucket), { recursive: true });
  // A bucket is a directory under s3/; find, rm and cp work on it.
  await stub(
    "mc",
    `[ -z "$MC_FAIL" ] || exit 1
cmd="$1"; shift
[ "$1" != --quiet ] || shift
case "$cmd" in
  find) [ -z "$LIST_FAIL" ] || exit 1
    [ -d "${root}/s3/$1" ] || exit 1
    cd "${root}/s3/$1" && find . -type f | sed "s|^\\.|$1|" ;;
  rm) rm "${root}/s3/$1" ;;
  cp) case "$2" in target/*) mkdir -p "$(dirname "${root}/s3/$2")" && cp "$1" "${root}/s3/$2" ;; esac ;;
esac`,
  );
  await stub(
    "mongodump",
    `[ -z "$DUMP_SAYS" ] || printf '%s\\n' "$DUMP_SAYS" >&2
[ -z "$DUMP_FAIL" ] || exit 3
for a in "$@"; do case "$a" in
  --config=*) cat "\${a#--config=}" > "${root}/conf"; ls -l "\${a#--config=}" | cut -c1-10 > "${root}/mode" ;;
  --archive=*) echo dump > "\${a#--archive=}" ;;
esac; done`,
  );
  await stub("mongorestore");
};

/** A fresh stub directory for each test; a spec calls it once, at its top. */
export function useHarness() {
  beforeEach(setUp);
  afterEach(() => rm(root, { recursive: true, force: true }));
}

export const env = {
  MONGO_URI: "mongodb://rx_backup:pw0rd@mongo:27017/rouvix?authSource=admin",
  RESTORE_URI: "mongodb://root:r00tpw@mongo:27017/?authSource=admin",
  S3_ENDPOINT: "http://minio:9000",
  S3_ACCESS_KEY: "live",
  S3_SECRET_KEY: "live/secret+1",
  S3_BUCKET: "rouvix-media",
  BACKUP_S3_ENDPOINT: "https://s3.example.com",
  BACKUP_S3_BUCKET: "bk",
  BACKUP_S3_ACCESS_KEY: "off",
  BACKUP_S3_SECRET_KEY: "off-secret",
};
export const secrets = [
  "pw0rd",
  "r00tpw",
  "live/secret",
  "off-secret",
  "app-secret",
];

export async function sh(args: string[], extra: Record<string, string> = {}) {
  const proc = Bun.spawn([shell, ...args], {
    env: {
      PATH: `${bin}:${scripts}:${Bun.env["PATH"]}`,
      BACKUP_DIR: data,
      BACKUP_LIB: join(scripts, "backup-lib"),
      TMPBASE: tmp,
      ...env,
      ...extra,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { out, err, code };
}
export const run = (extra?: Record<string, string>) =>
  sh([join(scripts, "backup-run")], extra);
export const calls = () =>
  readFile(join(root, "calls.log"), "utf8").catch(() => "");
export const dump = "mongo-20260101T000000Z.archive.gz";

export const object = async (path: string) => {
  const file = join(root, "s3", path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, "x");
};
export const stored = (path: string) => existsSync(join(root, "s3", path));
export const now = Math.floor(Date.now() / 1000);
export const epoch = (days = 0) => now - days * 86_400;
export const stamp = (days: number) =>
  new Date(epoch(days) * 1000)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z");
export const dumpOf = (days: number) => `mongo-${stamp(days)}.archive.gz`;
export const prune = (extra?: Record<string, string>) =>
  sh([join(scripts, "backup-prune")], extra);

/** A day far from the real one, at 00:00 UTC, for the loop's fake clock. */
export const day = 86_400 * 20_000;

// backup-loop with a fake clock: `sleep` moves it forward and stops the loop once
// it reaches UNTIL, `backup-run` takes TAKES seconds and exits with the next
// code of RESULTS (0 once they are used up), `timeout` only records its limit.
const clockStubs = async () => {
  await stub(
    "date",
    `now="$(cat "${root}/clock")"
case "$2" in
  +%s) echo "$now" ;;
  -d) case "$3" in
      @*) echo "\${3#@}" ;;
      *) h="\${3#today }"; h="\${h%:00}"
        echo $((now - now % 86400 + \${h#0} * 3600)) ;;
    esac ;;
esac`,
  );
  await stub(
    "sleep",
    `now=$(($(cat "${root}/clock") + $1))
echo "$now" > "${root}/clock"
[ "$now" -lt "$UNTIL" ] || kill -KILL "$PPID"`,
  );
  await stub("timeout", `shift 3; exec "$@"`);
  await stub(
    "backup-run",
    `now="$(cat "${root}/clock")"
echo "$now" >> "${root}/runs"
echo $((now + \${TAKES:-0})) > "${root}/clock"
n="$(wc -l < "${root}/runs")"
rc="$(echo "$RESULTS" | cut -d ' ' -f "$((n))")"
[ "\${rc:-0}" -eq 0 ] || echo "backup: FAILED (exit $rc)" >&2
exit "\${rc:-0}"`,
  );
};

/** Runs the loop from `start` until `until`; `runs` are the run times. */
export async function loop(options: {
  start: number;
  until: number;
  results: string;
  takes?: number;
  env?: Record<string, string>;
}) {
  await clockStubs();
  await writeFile(join(root, "clock"), `${options.start}\n`);
  const result = await sh([join(scripts, "backup-loop")], {
    UNTIL: String(options.until),
    RESULTS: options.results,
    TAKES: String(options.takes ?? 0),
    ...options.env,
  });
  const read = await readFile(join(root, "runs"), "utf8").catch(() => "");
  return {
    ...result,
    runs: read.split("\n").filter(Boolean).map(Number),
  };
}
