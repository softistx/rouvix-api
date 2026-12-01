import { type Clock, janus, systemClock } from "@softistx/janus";
import { defineModel, permissions } from "@softistx/janus/permissions";
import { createMongoAdapter } from "@softistx/janus-mongo";
import type { Db } from "mongodb";
import { z } from "zod";
import { type Background, background } from "@/shared/background";

export interface AuthOptions {
  // The database janus keeps its users, sessions, tokens and relations in.
  db: Db;
  // `fixedClock()` in tests: sessions expire by it.
  clock?: Clock;
  // The app's background (src/shared/background.ts): where what nobody waits
  // for runs from.
  background?: Background;
  // janus counts the codes asked for one number (5 per 10 minutes); `false`
  // counts nothing, for a spec that makes accounts through the same number.
  // Never set by the server.
  codeThrottle?: false;
}

// The account: janus's user, with the phone (E.164, normalised by the app
// before it reaches janus) as its login field. A person has one account for
// the platform and the organisations they belong to: it is global, never
// owned by an organisation. `suspendedAt` is an ISO date or null (janus keeps
// JSON): a suspended account still authenticates, so the API can tell it so,
// and passes no guard (src/auth/guards.ts). The phone is janus's phone
// identifier (`phone: { field: "phone", signUp: true }`): a code sent to it
// signs the account in, and a number nobody holds signs up on its first code.
// janus creates that account from the number alone, so every other field has
// a default or is null until the first sign-in sets it: `name` (the display
// name, asked once) and `countryCode` (from the number's dial code).
export const Account = z.object({
  phone: z.string().regex(/^\+[1-9]\d{7,14}$/),
  name: z.string().trim().min(1).max(120).nullable().default(null),
  locale: z.enum(["fr", "en"]).default("fr"),
  countryCode: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullable()
    .default(null),
  trustScore: z.number().int().min(0).max(100).default(50),
  finderBadge: z.boolean().default(false),
  suspendedAt: z.iso.datetime().nullable().default(null),
  // The e-mail copies of the notices (spec §5.6) go to `email` only once
  // `emailVerifiedAt` is set. The address's own proof (request, confirm) is the
  // sign-in's (spec §5.1) and sets the two; changing the address clears the date.
  email: z.email().nullable().default(null),
  emailVerifiedAt: z.iso.datetime().nullable().default(null),
});

// Janus, wired for rouvix: one account type with no password, whose sessions are read from
// `Authorization: Bearer` (the BFF keeps the token in its own cookie). Its
// permissions hold who is what, in janus's relations, over two kinds of
// object: the one `platform` (admins, moderators) and one `organisation` per
// tenant (admins, agents). `manage` is the admins', `moderate` the
// moderators' and the platform admins', `work` the agents' and the admins'.
export function createAuth(options: AuthOptions) {
  const clock = options.clock ?? systemClock;
  const store = createMongoAdapter(options.db);
  const accounts = janus({
    user: Account,
    phone: { field: "phone", signUp: true },
    store: store.store,
    relations: store.relations,
    clock,
    session: { lifespan: "30d", renewAfter: "1d" },
    ...(options.codeThrottle === false && { mail: { throttle: false } }),
  });
  const access = permissions({
    model: defineModel({
      subjects: accounts.types,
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
export type AccountType = Auth["accounts"]["types"][number];
