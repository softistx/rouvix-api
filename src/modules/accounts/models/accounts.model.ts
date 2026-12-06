import { defineCollection } from "@softistx/mongo";
import { z } from "zod";
import { accountId } from "@/shared/actors";

// The app's profile of a person, keyed by their Clavix `sub` (`_id`): the
// identity (sign-in, password, second factor, sessions) is Clavix's, this is
// what rouvix knows beyond it. Made on the first request of an unknown `sub`
// from the token's claims, or by the dated migration from the janus users
// (`2026-12-03-accounts-from-janus`). `provenPhone` is the number a legacy
// phone-code account proved; `contactPhone` the profile's own, never proved.
// `suspendedAt` is the moderation suspension, `disabledAt` the one Clavix's
// `user.disabled` webhook set: either one makes the account pass no guard.
export const accounts = defineCollection({
  name: "accounts",
  schema: z.object({
    _id: accountId,
    email: z.string().min(3),
    name: z.string().trim().min(1).max(120).nullable().default(null),
    // Clavix's profile (`user.profileUpdated`, `user.avatarChanged`): the given
    // and family names, and the picture's URL on Clavix. The URL stays on the
    // server (`GET /media/avatar` streams the bytes); the browser never gets it.
    givenName: z.string().trim().min(1).max(120).nullable().default(null),
    familyName: z.string().trim().min(1).max(120).nullable().default(null),
    pictureUrl: z.string().url().max(2048).nullable().default(null),
    locale: z.enum(["fr", "en"]).default("fr"),
    countryCode: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .nullable()
      .default(null),
    contactPhone: z
      .string()
      .regex(/^\+[1-9]\d{7,14}$/)
      .nullable()
      .default(null),
    provenPhone: z
      .string()
      .regex(/^\+[1-9]\d{7,14}$/)
      .nullable()
      .default(null),
    trustScore: z.number().int().min(0).max(100).default(50),
    finderBadge: z.boolean().default(false),
    suspendedAt: z.date().nullable().default(null),
    emailVerified: z.boolean().default(false),
    disabledAt: z.date().nullable().default(null),
  }),
  timestamps: true,
  indexes: [{ key: { email: 1 }, name: "accounts_email" }],
});

// The `sub`s Clavix deleted (`user.deleted`): only the sub and when, no personal
// data. A token still valid after the deletion is refused instead of making
// the row again.
export const erasedSubs = defineCollection({
  name: "erasedSubs",
  schema: z.object({
    _id: accountId,
    erasedAt: z.date(),
  }),
  timestamps: true,
});
