import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";

const NAMES = [
  "VAPID_PUBLIC_KEY",
  "VAPID_PRIVATE_KEY_FILE",
  "VAPID_SUBJECT",
] as const;

// Web Push's three settings are all or none: a half-set trio stops the process.
export function assertVapidComplete(
  values: Partial<Record<(typeof NAMES)[number], string | undefined>>,
): void {
  const missing = NAMES.filter((name) => values[name] === undefined);
  if (missing.length > 0 && missing.length < NAMES.length) {
    throw new Error(
      `VAPID_* is incomplete: ${missing.join(", ")} unset. Set all of ${NAMES.join(", ")}, or none for no Web Push.`,
    );
  }
}

// The id of a VAPID key pair, stored on each push subscription so a rotation
// knows which browsers subscribed under which key: the first 16 characters of
// the public key's sha256, base64url. It names the pair, it is no secret.
export const vapidKeyId = (publicKey: string) =>
  createHash("sha256").update(publicKey).digest("base64url").slice(0, 16);

const fileOps = {
  read: (path: string) => readFileSync(path, "utf8"),
  mode: (path: string) => statSync(path).mode,
};

const codeOf = (error: unknown) =>
  typeof error === "object" && error !== null && "code" in error
    ? String((error as { code: unknown }).code)
    : "unknown";

// Reads the private key from its mounted secret file (never an environment
// variable, which `docker inspect` and a crash dump show), refuses a file that
// group or other can read, and checks its shape. Every message names the path
// and the error code (EACCES, ENOENT), never the content. The key is not
// returned: nothing in the API signs a push yet (src/config/push.ts).
export function vapidKeyIdOf(
  publicKey: string,
  privateKeyFile: string | undefined,
  ops: Partial<typeof fileOps> = {},
): string {
  if (privateKeyFile === undefined) {
    throw new Error("VAPID_PRIVATE_KEY_FILE is unset");
  }
  const { read, mode } = { ...fileOps, ...ops };
  let text: string;
  try {
    if ((mode(privateKeyFile) & 0o077) !== 0) {
      throw Object.assign(new Error("mode"), { code: "EMODE" });
    }
    text = read(privateKeyFile).trim();
  } catch (error) {
    const code = codeOf(error);
    throw new Error(
      code === "EMODE"
        ? `VAPID_PRIVATE_KEY_FILE: ${privateKeyFile} is readable by group or other (chmod 600)`
        : `VAPID_PRIVATE_KEY_FILE: cannot read ${privateKeyFile} (${code})`,
    );
  }
  if (!/^[A-Za-z0-9_-]{43}$/.test(text)) {
    throw new Error(
      `VAPID_PRIVATE_KEY_FILE: ${privateKeyFile} does not hold a 43-character base64url key`,
    );
  }
  return vapidKeyId(publicKey);
}
