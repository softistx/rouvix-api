import { type Clock, systemClock } from "@softistx/janus";
import { defineModel, permissions } from "@softistx/janus/permissions";
import { createMongoAdapter } from "@softistx/janus-mongo";
import type { AppMongo } from "@/config/db";
import { AccountsRepository } from "@/modules/accounts/accounts.repository";
import { type Background, background } from "@/shared/background";

export interface AuthOptions {
  // The app's database: the `accounts` collection and janus's relations.
  db: AppMongo["db"];
  // `fixedClock()` in tests.
  clock?: Clock;
  // The app's background (src/shared/background.ts): where what nobody waits
  // for runs from.
  background?: Background;
}

// What the API holds of who is who. Identity is Clavix's (src/config/clavix.ts
// verifies its access tokens); here are the app's profiles (`accounts`, keyed by
// the Clavix `sub`) and, in janus's relations, the roles over two kinds of
// object: the one `platform` (admins, moderators) and one `organisation` per
// tenant (admins, agents). `manage` is the admins', `moderate` the moderators'
// and the platform admins', `work` the agents' and the admins'. The relations
// stay janus's (`@softistx/janus/permissions`) until they move to limix.
export function createAuth(options: AuthOptions) {
  const clock = options.clock ?? systemClock;
  const store = createMongoAdapter(options.db);
  const accounts = new AccountsRepository(options.db);
  const access = permissions({
    model: defineModel({
      subjects: ["user"],
      types: {
        platform: {
          related: { admins: ["user"], moderators: ["user"] },
          permits: { manage: ["admins"], moderate: ["moderators", "manage"] },
        },
        organisation: {
          related: { admins: ["user"], agents: ["user"] },
          permits: { manage: ["admins"], work: ["agents", "manage"] },
        },
      },
    }),
    store: store.relations,
  });
  return {
    accounts,
    permissions: access,
    clock,
    background: options.background ?? background(),
  };
}

export type Auth = ReturnType<typeof createAuth>;
export type AccountType = "user";
