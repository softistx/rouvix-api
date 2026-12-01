import { defineCollection, id } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "@/shared/actors";

// What a receipt declares, copied from the listing when it is issued so that
// a later edit of the listing does not rewrite a document already handed out.
// The author's own facts: the public check reads none of them but the type.
export const receiptFacts = z.object({
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  categoryKey: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
  documentType: z
    .string()
    .regex(/^[A-Z][A-Z0-9_]*$/)
    .nullable(),
  title: z.string().min(1).max(120),
  description: z.string().max(2000),
  // The day it was lost, `YYYY-MM-DD`.
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  placeLabel: z.string().min(1).max(160),
  city: z.string().max(80).nullable(),
  // An ID document as the public view shows it: never the whole number.
  maskedNumber: z.string().max(40).nullable(),
  holderHint: z.string().max(60).nullable(),
});
export type ReceiptFacts = z.infer<typeof receiptFacts>;

// The loss receipt of a lost listing (spec §5.14): a declaration by rouvix,
// not an official document. One per listing (unique index), numbered per
// country and year. Only the sha256 of the verification token is kept: the
// token is shown once, at issue, and checked by comparing hashes.
export const receipts = defineCollection({
  name: "receipts",
  schema: z.object({
    _id: id(),
    listingId: id(),
    authorId: accountId,
    reference: z.string().regex(/^RVX-[A-Z]{2}-\d{4}-\d{6,}$/),
    countryCode: z.string().regex(/^[A-Z]{2}$/),
    year: z.number().int(),
    sequence: z.number().int().min(1),
    tokenHash: z.string().regex(/^[0-9a-f]{64}$/),
    facts: receiptFacts,
    issuedAt: z.date(),
  }),
  timestamps: true,
  actors,
  indexes: [
    // One receipt per listing, whatever the races.
    { key: { listingId: 1 }, name: "receipts_listing", unique: true },
    { key: { reference: 1 }, name: "receipts_reference", unique: true },
  ],
});
