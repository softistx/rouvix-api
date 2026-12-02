import {
  bunHasher,
  type Clock,
  janus,
  type PasswordHasher,
  systemClock,
} from "@softistx/janus";
import { defineModel, permissions } from "@softistx/janus/permissions";
import { createMongoAdapter } from "@softistx/janus-mongo";
import type { Db } from "mongodb";
import { z } from "zod";
import { PASSWORD_MIN_LENGTH } from "@/modules/accounts/accounts.utils";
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
  // How passwords are hashed: argon2id through Bun by default; a spec gives a
  // cheap one. Never set by the server.
  hasher?: PasswordHasher;
}

// The account: janus's user, signed in by e-mail and password (owner,
// 2026-12-01: no SMS yet). A person has one account for the platform and the
// organisations they belong to: it is global, never owned by an organisation.
// `suspendedAt` is an ISO date or null (janus keeps JSON): a suspended account
// still authenticates, so the API can tell it so, and passes no guard
// (src/auth/guards.ts). `email` is the login (janus needs a required string
// for it) and its proof is janus's own `emailVerified`.
//
// `contactPhone` is the profile's phone, set through `updateProfile`: not
// unique, not verified until SMS exists, and required only to declare or claim
// (`accounts.errors.phone-required`). `phone` is janus's phone identifier
// (`phone: { field: "phone" }`): unique, a code sent to it signs the account in
// (the kept phone-code sign-in), but a number no account holds signs nobody up.
// It is set on accounts created before the e-mail sign-up and by nothing else.
export const Account = z.object({
  email: z.email(),
  phone: z
    .string()
    .regex(/^\+[1-9]\d{7,14}$/)
    .optional(),
  contactPhone: z
    .string()
    .regex(/^\+[1-9]\d{7,14}$/)
    .nullable()
    .default(null),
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
});

// Janus, wired for rouvix: one account type signed in by e-mail and password, whose sessions are read from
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
    password: { login: "email", minLength: PASSWORD_MIN_LENGTH },
    hasher: options.hasher ?? bunHasher({ concurrency: 2 }),
    phone: { field: "phone" },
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
