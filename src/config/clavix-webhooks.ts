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
import { AccountEventsService } from "@/modules/accounts";
import { clavixProfileOf, type ProfileOf } from "./clavix";
import { redis } from "./redis";

// Clavix's user webhooks (POST /webhooks/clavix, Standard Webhooks): the
// receiver checks the signature and the size, handles each delivery once and
// keeps `user.disabled` and `user.enabled` in order. `secretFile` is read on the
// first delivery (CLAVIX_WEBHOOK_SECRET_FILE); without one the answer is a 503
// and Clavix retries. Shared stores in Redis, in-process ones without it.
export function clavixWebhookPlugin(
  auth: Pick<Auth, "accounts" | "permissions">,
  options: { secret?: string; profileOf?: ProfileOf } = {},
) {
  const events = new AccountEventsService(auth);
  const shared = redis?.client;
  const profileOf = options.profileOf ?? clavixProfileOf();
  // The user is re-read through the machine client: the events carry ids only.
  const refresh = async (sub: string) =>
    events.refreshProfile(sub, await profileOf(sub));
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
    resolve: async (sub) => (await auth.accounts.find(sub))?.id ?? null,
    on: {
      "user.disabled": ({ user, at }) => events.disable(user, at ?? new Date()),
      "user.enabled": ({ user }) => events.enable(user),
      "user.deleted": ({ user }) => events.erase(user),
      "user.profileUpdated": ({ user }) => refresh(user),
      "user.avatarChanged": ({ user }) => refresh(user),
      "user.avatarRemoved": ({ user }) => refresh(user),
    },
    onLog: (message) => console.warn("clavix webhook:", message),
  });
  return clavixWebhookRoute(webhooks);
}
