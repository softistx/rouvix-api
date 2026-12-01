import { defineCollection, id } from "@softistx/mongo";
import { z } from "zod";

// A browser an identity subscribed to Web Push: the push service's `endpoint`
// (unique: a browser belongs to one identity, the last to subscribe) and the
// two keys that encrypt a payload for it. Secrets of their device, never
// returned by any resolver. The owner is the OpenID pair (`iss`, `sub`)
// (src/auth/identity.ts), not an account id; `keyId` names the VAPID key pair
// the browser subscribed under (null for a row made before key ids), so a
// rotation knows which subscriptions need a new `subscribe`.
export const pushSubscriptions = defineCollection({
  name: "pushSubscriptions",
  schema: z.object({
    _id: id(),
    iss: z.string().max(256),
    sub: z.string().max(256),
    keyId: z.string().max(64).nullable().default(null),
    endpoint: z.string().max(2048),
    p256dh: z.string().max(128),
    auth: z.string().max(64),
  }),
  timestamps: true,
  indexes: [
    { key: { endpoint: 1 }, name: "push_endpoint", unique: true },
    {
      key: { iss: 1, sub: 1, endpoint: 1 },
      name: "push_identity_endpoint",
      unique: true,
    },
    { key: { iss: 1, sub: 1, createdAt: -1 }, name: "push_identity" },
  ],
});
