import { defineCollection, id } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "@/shared/actors";
import { tenantField } from "@/tenancy";

export const registerStatus = z.enum([
  "STORED",
  "PUBLISHED",
  "HANDED_OVER",
  "TRANSFERRED",
  "DESTROYED",
]);
export type RegisterStatus = z.infer<typeof registerStatus>;

// Where an item went when the register passed it on: the police, or the
// authority that issued the document.
export const transferTarget = z.enum(["POLICE", "ISSUER"]);
export type TransferTarget = z.infer<typeof transferTarget>;

export const registerEventType = z.enum([
  "RECEIVED",
  "EDITED",
  "PUBLISHED",
  "HANDED_OVER",
  "TRANSFERRED",
  "DESTROYED",
]);
export type RegisterEventType = z.infer<typeof registerEventType>;

// One line of the register's history: who did what, when. Appended by every
// change, never edited.
export const registerEvent = z.object({
  at: z.date(),
  by: accountId,
  type: registerEventType,
  detail: z.string().max(200).nullable().default(null),
});
export type RegisterEvent = z.infer<typeof registerEvent>;

// An item an organisation received (spec §5.12). Organisation-owned: read and
// written through `scoped()` only, so another organisation's entry is found by
// nobody. `number` is the entry's place in the organisation's register, from 1
// and never reused (the unique index decides two parallel intakes). It is never
// deleted: a destroyed or handed-over item stays in the register as its status.
// `photoKeys` are the agent's own uploads until the entry is published as a
// FOUND listing (`listingId`), which then carries them. `handedOverTo` is the
// claimant's account, kept for the register's record only. `documentKeys` are
// private papers of the deposit (uploads of `organisation-documents`), read by
// the organisation's agents only and never put on a listing.
export const registerEntries = defineCollection({
  name: "registerEntries",
  schema: z.object({
    _id: id(),
    ...tenantField,
    number: z.number().int().min(1),
    receivedAt: z.date(),
    receivedFrom: z.string().trim().min(1).max(200).nullable().default(null),
    foundAt: z.date(),
    categoryKey: z.string().min(1).max(40),
    title: z.string().trim().min(3).max(120),
    description: z.string().trim().min(1).max(2000).nullable().default(null),
    photoKeys: z.array(z.uuid()).max(5).default([]),
    documentKeys: z.array(z.uuid()).max(5).default([]),
    storage: z
      .object({
        shelf: z.string().trim().min(1).max(40).nullable().default(null),
        box: z.string().trim().min(1).max(40).nullable().default(null),
      })
      .default({ shelf: null, box: null }),
    status: registerStatus,
    listingId: id().nullable().default(null),
    handedOverTo: accountId.nullable().default(null),
    transferredTo: transferTarget.nullable().default(null),
    // When the retention job proposed the item for destruction: its stay passed
    // the organisation's delay. Only a proposal: an agent destroys it.
    destructionProposedAt: z.date().nullable().default(null),
    events: z.array(registerEvent).default([]),
  }),
  timestamps: true,
  optimisticLock: true,
  actors,
  indexes: [
    {
      key: { organisationId: 1, number: 1 },
      unique: true,
      name: "register_entries_number",
    },
    {
      key: { organisationId: 1, status: 1, number: -1 },
      name: "register_entries_status",
    },
    {
      key: { organisationId: 1, listingId: 1 },
      name: "register_entries_listing",
      sparse: true,
    },
    // The two below have no organisation first: a media read names a key alone
    // (`RegisterAttachments`).
    { key: { photoKeys: 1 }, name: "register_entries_photos" },
    {
      key: { documentKeys: 1 },
      unique: true,
      name: "register_entries_documents",
      partialFilterExpression: { documentKeys: { $type: "string" } },
    },
  ],
});
