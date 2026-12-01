import { defineCollection, id } from "@softistx/mongo";
import { z } from "zod";

// The codes tried on one handover (spec §5.11): the count of the comparisons
// made, moved by an atomic increment BEFORE the comparison, so parallel guesses
// are counted one by one and no more than the allowed number of them is ever
// compared (written with the driver's own upsert). Never read by a resolver:
// the number is the lock, not an answer.
export const handoverAttempts = defineCollection({
  name: "handoverAttempts",
  schema: z.object({
    _id: id(),
    handoverId: id(),
    count: z.number().int().min(0).default(0),
  }),
  timestamps: true,
  indexes: [
    {
      key: { handoverId: 1 },
      name: "handover_attempts_handover",
      unique: true,
    },
  ],
});
