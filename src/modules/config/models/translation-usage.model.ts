import { defineCollection } from "@softistx/mongo";
import { z } from "zod";

// The tokens the automatic translation of labels spent in a month, for the
// whole platform. `_id` is the month (`YYYY-MM`, UTC); `tokens` counts what was
// billed plus what calls in flight have `reserved`; `stoppedAt` is the cap the
// month was found full at.
export const translationUsage = defineCollection({
  name: "translationUsage",
  schema: z.object({
    _id: z.string().regex(/^\d{4}-\d{2}$/),
    tokens: z.number().int(),
    reserved: z.number().int(),
    stoppedAt: z.number().int().nullable(),
  }),
});
