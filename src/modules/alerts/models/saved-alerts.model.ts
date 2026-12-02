import { defineCollection, id } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "@/shared/actors";

export const alertKind = z.enum(["SEARCH", "MY_DOCUMENT"]);
export type AlertKind = z.infer<typeof alertKind>;

const hash = z
  .string()
  .regex(/^[0-9a-f]{64}$/)
  .nullable()
  .default(null);

const point = z.object({
  type: z.literal("Point"),
  coordinates: z.tuple([z.number(), z.number()]),
});

// An account's saved alert (spec §5.8), its own (`ownerId`, the only reader).
// A `SEARCH` alert keeps the filter of a public search. A `MY_DOCUMENT` alert
// ("a CNI found under my name") keeps NO plain text: the holder's name as a
// keyed hash of its folded, sorted words and the number's last four characters
// as a keyed hash (what a found document's own hashes are compared to) and
// sealed (the vault's key, never returned). Platform data, archived on delete.
export const savedAlerts = defineCollection({
  name: "savedAlerts",
  schema: z.object({
    _id: id(),
    ownerId: accountId,
    kind: alertKind,
    countryCode: z.string().regex(/^[A-Z]{2}$/),
    filter: z
      .object({
        text: z.string().nullable().default(null),
        kind: z.enum(["LOST", "FOUND"]).nullable().default(null),
        categoryKey: z.string().nullable().default(null),
        documentType: z.string().nullable().default(null),
        city: z.string().nullable().default(null),
        dateFrom: z.string().nullable().default(null),
        dateTo: z.string().nullable().default(null),
        near: z
          .object({
            point: z.object({ latitude: z.number(), longitude: z.number() }),
            radiusM: z.number().int(),
          })
          .nullable()
          .default(null),
      })
      .nullable()
      .default(null),
    documentType: z.string().nullable().default(null),
    holderHash: hash,
    last4Hash: hash,
    last4Sealed: z.string().max(200).nullable().default(null),
    place: z
      .object({ point, radiusM: z.number().int() })
      .nullable()
      .default(null),
  }),
  timestamps: true,
  softDelete: true,
  actors,
  indexes: [
    { key: { ownerId: 1, createdAt: -1 }, name: "saved_alerts_owner" },
    {
      key: { kind: 1, countryCode: 1, documentType: 1 },
      name: "saved_alerts_kind",
    },
  ],
});

// A saved alert already told about a listing: one document per pair, which
// makes the job's re-runs (an edit, a retry) silent. `notifiedAt` stays null
// until the owner was told: a hit still null is told again by the next run.
export const alertHits = defineCollection({
  name: "alertHits",
  schema: z.object({
    _id: id(),
    alertId: id(),
    listingId: id(),
    notifiedAt: z.date().nullable().default(null),
  }),
  timestamps: true,
  indexes: [
    {
      key: { alertId: 1, listingId: 1 },
      name: "alert_hits_pair",
      unique: true,
    },
  ],
});
