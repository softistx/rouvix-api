import { defineCollection, id } from "@softistx/mongo";
import { z } from "zod";

// The last receipt number issued per (country, year), moved by one atomic
// `$inc` upsert (ReceiptCounters.next) and nothing else. Never read by a
// resolver: the number is the answer.
export const receiptCounters = defineCollection({
  name: "receiptCounters",
  schema: z.object({
    _id: id(),
    countryCode: z.string().regex(/^[A-Z]{2}$/),
    year: z.number().int(),
    last: z.number().int().min(0).default(0),
  }),
  timestamps: true,
  indexes: [
    {
      key: { countryCode: 1, year: 1 },
      name: "receipt_counters_country_year",
      unique: true,
    },
  ],
});
