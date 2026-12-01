import { defineCollection } from "@softistx/mongo";
import { z } from "zod";

const unit = z.number().min(0).max(1);

// The matching threshold and weights the platform admin tunes (spec §6): one
// document, `_id: "matching"`, made by the first `updateMatchingSettings`; until
// then the defaults of matching.rules.ts hold. Platform data, never a tenant's.
export const matchingSettings = defineCollection({
  name: "matchingSettings",
  schema: z.object({
    _id: z.literal("matching"),
    threshold: unit,
    weights: z.object({
      text: unit,
      distance: unit,
      date: unit,
      attributes: unit,
    }),
  }),
  timestamps: true,
});
