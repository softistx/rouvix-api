/**
 * What restore.ts stands on: the env file, its arguments, and running a script
 * in the running `backup` container with the Mongo root URI. The URI goes to the
 * compose process's environment and is passed on by name (`-e RESTORE_URI`), so
 * it is in no argument list. No import of a package: these run on a host without node_modules.
 */

export const fail = (message: string): never => {
  console.error(`restore: ${message}`);
  process.exit(1);
};

export function parseEnv(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!match?.[1]) continue;
    values[match[1]] = (match[2] ?? "").trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  return values;
}

/** The known flags, `--name value` for those in `valued`; refuses the rest. */
export function parseArgs(args: string[], flags: string[], valued: string[]) {
  const found = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const name = args[i] as string;
    if (flags.includes(name)) found.set(name, "");
    else if (valued.includes(name) && args[i + 1] !== undefined)
      found.set(name, args[++i] as string);
    else throw new Error(`unknown or incomplete argument ${name}`);
  }
  return found;
}

export function dumpName(value: string): string {
  if (value !== "latest" && !/^mongo-[0-9TZ]+\.archive\.gz$/.test(value))
    throw new Error(`unexpected dump name ${value}`);
  return value;
}

export const timestamp = (now: Date) =>
  now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "");

export async function loadStack(envFile: string) {
  const file = Bun.file(envFile);
  if (!(await file.exists())) fail(`${envFile} does not exist`);
  const values = parseEnv(await file.text());
  const root =
    values["MONGO_ROOT_PASSWORD"] ??
    fail("MONGO_ROOT_PASSWORD is missing from the env file");
  const database = values["MONGO_DATABASE"] || "rouvix";
  const uri = `mongodb://root:${encodeURIComponent(root)}@rouvix-mongo:27017/?replicaSet=rs0&authSource=admin`;

  /**
   * `sh -c script` in the backup container. `vars` are on the command line;
   * the `secrets` go to the compose process's environment, passed on by name.
   */
  const run = async (
    vars: Record<string, string>,
    script: string,
    secrets: Record<string, string> = {},
  ) => {
    const names = Object.entries(vars).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
    const proc = Bun.spawn(
      [
        "docker",
        "compose",
        "-f",
        `${import.meta.dir}/docker-compose.yaml`,
        "--env-file",
        envFile,
        "exec",
        "-T",
        "-e",
        "RESTORE_URI",
        ...Object.keys(secrets).flatMap((name) => ["-e", name]),
        ...names,
        "backup",
        "sh",
        "-c",
        script,
      ],
      {
        env: { ...process.env, ...secrets, RESTORE_URI: uri },
        stdin: "ignore",
        stdout: "inherit",
        stderr: "inherit",
      },
    );
    const code = await proc.exited;
    if (code !== 0) fail(`the script in the backup container exited ${code}`);
  };

  return { database, values, run };
}
