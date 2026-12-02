import { defineCollection } from "@softistx/mongo";
import { z } from "zod";
import { accountId, actors } from "@/shared/actors";

// A file a signed-in account uploaded to `/media`, recorded by the upload's
// response hook: `_id` is the media key and `kind` the media kind it went to
// (`listing-photos`, `claim-selfies`). A listing may carry only the photo keys
// its author uploaded, each once; a claim only a selfie key of its claimant.
export const listingUploads = defineCollection({
  name: "listingUploads",
  schema: z.object({
    _id: z.uuid(),
    accountId,
    kind: z.string().min(1),
    contentType: z.string().min(1),
    size: z.number().int().min(0),
  }),
  timestamps: true,
  actors,
  indexes: [{ key: { accountId: 1, createdAt: -1 }, name: "uploads_account" }],
});
