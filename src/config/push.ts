import { stat } from "node:fs/promises";
import type { PushOptions } from "@softistx/notify";
import { createWebPushSender, loadVapidKeyFile } from "@softistx/push";
import { env } from "./env";

// The Web Push identity, read once at start-up from the VAPID key file
// (`PUSH_VAPID_FILE`). No variable, or nothing there (an empty file, or the
// /dev/null compose mounts by default): undefined, so push is unavailable and
// the rest of the notifications work. A named file that holds no key is warned
// about; the unset variable and /dev/null are how push is left off.
export async function loadPush(
  file: string | undefined,
): Promise<PushOptions | undefined> {
  if (file === undefined) return undefined;
  // The package refuses a path that is not a regular file: the /dev/null that
  // compose mounts when no key file is given means "no key".
  const info = await stat(file).catch(() => null);
  if (info?.isCharacterDevice()) return undefined;
  const keyRing = await loadVapidKeyFile(file);
  if (keyRing === null) {
    console.warn(
      "rouvix-api: PUSH_VAPID_FILE is set but holds no key: push is off",
    );
    return undefined;
  }
  return { sender: await createWebPushSender({ keyRing }), keys: keyRing };
}

export const serverPush = await loadPush(env.PUSH_VAPID_FILE);
