import { clavixEnv } from "@softistx/alxia-clavix/env";
import {
  clavixWebhookRoute,
  clavixWebhooks,
  memoryDedupeStore,
  memoryStatusOrderStore,
} from "@softistx/alxia-clavix/webhooks";
import {
  redisWebhookDedupeStore,
  redisWebhookStatusOrderStore,
} from "@softistx/alxia-redis";
import type { Auth } from "@/auth/auth";
import {
  AccountEventsService,
  type IdentityDirectory,
} from "@/modules/accounts";
import { redis } from "./redis";

// Clavix's user webhooks (POST /webhooks/clavix, Standard Webhooks): the
// receiver checks the signature and the size, handles each delivery once and
// keeps `user.disabled` and `user.enabled` in order. `secretFile` is read on the
// first delivery (CLAVIX_WEBHOOK_SECRET_FILE); without one the answer is a 503
// and Clavix retries. Shared stores in Redis, in-process ones without it.
export function clavixWebhookPlugin(
  auth: Pick<Auth, "accounts" | "permissions">,
  options: { secret?: string; identity: Pick<IdentityDirectory, "forget"> },
) {
  const events = new AccountEventsService(auth);
  const shared = redis?.client;
  // The profile and the photo are Clavix's, read live: the three profile
  // events only drop the cached identity, so the next read is fresh.
  const forget = (sub: string) => options.identity.forget(sub);
  const webhooks = clavixWebhooks({
    ...(options.secret === undefined
      ? { secretFile: clavixEnv({ resource: true }).webhookSecretFile }
      : { secret: options.secret }),
    dedupe: shared
      ? redisWebhookDedupeStore(shared, { name: "rouvix:clavix-webhooks" })
      : memoryDedupeStore(),
    order: shared
      ? redisWebhookStatusOrderStore(shared, { name: "rouvix:clavix-order" })
      : memoryStatusOrderStore(),
    // Every sub resolves, held or not: `user.deleted` of one the app has not
    // seen yet still writes its tombstone, so a token minted before the deletion
    // makes no row. The other handlers only update, which matches no row.
    resolve: (sub) => sub,
    on: {
      "user.disabled": ({ user, at }) => events.disable(user, at ?? new Date()),
      "user.enabled": ({ user }) => events.enable(user),
      "user.deleted": ({ user }) => events.erase(user),
      "user.profileUpdated": ({ user }) => forget(user),
      "user.avatarChanged": ({ user }) => forget(user),
      "user.avatarRemoved": ({ user }) => forget(user),
    },
    onLog: (message) => console.warn("clavix webhook:", message),
  });
  return clavixWebhookRoute(webhooks);
}
