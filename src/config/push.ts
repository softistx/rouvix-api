import { disabledPushSender, logPushSender, type PushSender } from "@/push";
import { env } from "./env";

// The server's Web Push adapter. No VAPID key: push is off (`subscribePush` is
// refused with `push-unavailable`, the in-app notices and the e-mail copies go
// on). The private key is read from its secret file at start-up
// (VAPID_PRIVATE_KEY_FILE, src/config/vapid.ts) and each subscription stores the
// id of the key pair it subscribed under. Keys outside
// production: the log adapter, which prints what it would send.
//
// There is no production adapter yet: no in-house package signs and encrypts a
// Web Push request (RFC 8030, 8291, 8292), and this API writes no cryptography
// of its own. Until one is released, keys set in production stop the process
// rather than let subscribers believe pushes leave.
export function serverPush(
  vapidKeyId: string | null = env.VAPID_KEY_ID,
  production: boolean = Bun.env.NODE_ENV === "production",
): PushSender {
  if (vapidKeyId === null) return disabledPushSender();
  if (production) {
    throw new Error(
      "VAPID_* is set but no Web Push adapter exists for production yet: unset it, push stays off",
    );
  }
  return logPushSender(vapidKeyId);
}
