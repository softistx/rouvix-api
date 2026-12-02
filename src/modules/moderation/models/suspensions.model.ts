import { defineCollection, id } from "@softistx/mongo";
import { z } from "zod";
import { accountId } from "@/shared/actors";

export const suspensionStatus = z.enum(["ACTIVE", "LIFTED"]);
export type SuspensionStatus = z.infer<typeof suspensionStatus>;

// The suspension of an account (spec §5.13): at most one document per account,
// moved between ACTIVE and LIFTED by conditional writes (the unique index
// refuses a second suspension of an account that is already suspended). The
// reason is the moderator's, kept for the audit; it is never returned to
// anyone but the moderators. `count` is how many times the account was
// suspended. janus holds the account's `suspendedAt`, mirrored after this
// write wins.
export const suspensions = defineCollection({
  name: "suspensions",
  schema: z.object({
    _id: id(),
    accountId,
    status: suspensionStatus,
    reason: z.string().trim().min(1).max(500),
    by: accountId,
    at: z.date(),
    liftedBy: accountId.nullable().default(null),
    liftedAt: z.date().nullable().default(null),
    count: z.number().int().min(1).default(1),
  }),
  timestamps: true,
  indexes: [
    { key: { accountId: 1 }, name: "suspensions_account", unique: true },
  ],
});
