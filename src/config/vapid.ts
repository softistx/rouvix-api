import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

// The id of a VAPID key pair, stored on each push subscription so a rotation
// knows which browsers subscribed under which key: the first 16 characters of
// the public key's sha256, base64url. It names the pair, it is no secret.
export const vapidKeyId = (publicKey: string) =>
  createHash("sha256").update(publicKey).digest("base64url").slice(0, 16);

// Reads the private key from its mounted secret file (never an environment
// variable, which `docker inspect` and a crash dump show) and checks its shape;
// throws a message that names the path and never the content. The key is not
// returned: nothing in the API signs a push yet (src/config/push.ts).
export function vapidKeyIdOf(
  publicKey: string,
  privateKeyFile: string | undefined,
  read: (path: string) => string = (path) => readFileSync(path, "utf8"),
): string {
  if (privateKeyFile === undefined) {
    throw new Error("VAPID_PRIVATE_KEY_FILE is unset");
  }
  let text: string;
  try {
    text = read(privateKeyFile).trim();
  } catch {
    throw new Error(`VAPID_PRIVATE_KEY_FILE: cannot read ${privateKeyFile}`);
  }
  if (!/^[A-Za-z0-9_-]{43}$/.test(text)) {
    throw new Error(
      `VAPID_PRIVATE_KEY_FILE: ${privateKeyFile} does not hold a 43-character base64url key`,
    );
  }
  return vapidKeyId(publicKey);
}
