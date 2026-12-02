import { defineCollection, id } from "@softistx/mongo";
import { z } from "zod";
import { accountId } from "@/shared/actors";

export const MAX_THANKS_CHARS = 300;

// What one side says of the other after a handover (spec §5.11): 1 to 5 stars
// and optional thanks. One per side and handover, held by the unique index
// whatever the races. Platform data keyed by the two accounts.
export const reviews = defineCollection({
  name: "reviews",
  schema: z.object({
    _id: id(),
    handoverId: id(),
    fromId: accountId,
    toId: accountId,
    stars: z.number().int().min(1).max(5),
    thanks: z
      .string()
      .trim()
      .min(1)
      .max(MAX_THANKS_CHARS)
      .nullable()
      .default(null),
  }),
  timestamps: true,
  indexes: [
    { key: { handoverId: 1, fromId: 1 }, name: "reviews_once", unique: true },
    { key: { toId: 1, createdAt: -1 }, name: "reviews_received" },
  ],
});
