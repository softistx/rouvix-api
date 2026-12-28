import { defineCollection, id } from "@softistx/mongo";
import { z } from "zod";
import { actors } from "@/shared/actors";

export const organisationKind = z.enum([
  "TOWN_HALL",
  "POLICE",
  "STATION",
  "SCHOOL",
  "HOTEL",
  "OTHER",
]);
export type OrganisationKind = z.infer<typeof organisationKind>;

// Where an organisation stands on the "vérifié" badge (spec §5.12). The
// organisation asks (`REQUESTED`); the platform's decision (`VERIFIED` with
// `verifiedAt`, or `REJECTED`) is the moderation slice's (#12).
export const verificationStatus = z.enum([
  "NONE",
  "REQUESTED",
  "VERIFIED",
  "REJECTED",
]);
export type VerificationStatus = z.infer<typeof verificationStatus>;

export const DEFAULT_DESTRUCTION_DAYS = 180;

// The plan an organisation is on: a label the platform's operators set, which
// changes nothing of what the organisation may do.
export const organisationPlan = z.enum(["FREE", "PRO", "ENTERPRISE"]);
export type OrganisationPlan = z.infer<typeof organisationPlan>;

// A symbol's name in the client's icon set, `<set>/<style>/<name>`.
export const ICON_NAME = /^[a-z0-9-]+\/[a-z0-9-]+\/[a-z0-9-]+$/;
export const MAX_ICON_NAME = 100;

// The tenant: every organisation-owned document carries its `_id` as
// `organisationId`. `slug` names it in URLs (`/:slug`) and is retired with it:
// an archived organisation keeps its slug, so a link never comes to name
// another one. `verifiedAt` is the "vérifié" badge, granted by the platform
// (a moderator, a later slice); an organisation starts unverified. `address`,
// `location`, `hours` and the two contacts are the public page's (spec §5.12);
// `verificationDocuments` are media keys of the private `organisation-documents`
// kind, read by the organisation's administrators and the moderators only.
// The organisation's own mark is a picture (`logoKey`, a media key of the
// private `organisation-logos` kind, read by its members) or a symbol
// (`iconName`), never both; a document written before them has neither.
export const organisations = defineCollection({
  name: "organisations",
  schema: z.object({
    _id: id(),
    name: z.string().trim().min(2).max(120),
    slug: z
      .string()
      .min(2)
      .max(63)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    kind: organisationKind,
    city: z.string().trim().min(1).max(120),
    countryCode: z.string().regex(/^[A-Z]{2}$/),
    verifiedAt: z.date().nullable().default(null),
    logoKey: z.uuid().nullable().default(null),
    iconName: z
      .string()
      .max(MAX_ICON_NAME)
      .regex(ICON_NAME)
      .nullable()
      .default(null),
    address: z.string().trim().min(1).max(200).nullable().default(null),
    location: z
      .object({
        type: z.literal("Point"),
        coordinates: z.tuple([
          z.number().min(-180).max(180),
          z.number().min(-90).max(90),
        ]),
      })
      .nullable()
      .default(null),
    hours: z.string().trim().min(1).max(400).nullable().default(null),
    contactPhone: z.string().trim().min(1).max(30).nullable().default(null),
    contactEmail: z.string().trim().min(3).max(120).nullable().default(null),
    verificationStatus: verificationStatus.default("NONE"),
    verificationRequestedAt: z.date().nullable().default(null),
    verificationDocuments: z
      .array(z.object({ key: z.uuid() }))
      .max(5)
      .default([]),
    isSafePlace: z.boolean().default(false),
    destructionDelayDays: z
      .number()
      .int()
      .min(30)
      .max(730)
      .default(DEFAULT_DESTRUCTION_DAYS),
    // Set by the platform's operators (src/modules/platform). While
    // `suspendedAt` is set the organisation is read-only. A quota that is null
    // is no limit; `quotaSequence` is what two writes counted against one
    // meet on. A document written before these has none of them.
    suspendedAt: z.date().nullable().default(null),
    plan: organisationPlan.default("FREE"),
    quotas: z
      .object({
        maxMembers: z.number().int().min(1).nullable(),
        maxRegisterEntries: z.number().int().min(1).nullable(),
      })
      .default({ maxMembers: null, maxRegisterEntries: null }),
    quotaSequence: z.number().int().default(0),
  }),
  timestamps: true,
  softDelete: true,
  optimisticLock: true,
  actors,
  indexes: [
    { key: { slug: 1 }, unique: true, name: "organisations_slug_unique" },
    {
      key: { logoKey: 1 },
      name: "organisations_logo_key_unique",
      unique: true,
      partialFilterExpression: { logoKey: { $type: "string" } },
    },
    {
      key: { "verificationDocuments.key": 1 },
      name: "organisations_document_key_unique",
      unique: true,
      partialFilterExpression: {
        "verificationDocuments.key": { $type: "string" },
      },
    },
  ],
});
