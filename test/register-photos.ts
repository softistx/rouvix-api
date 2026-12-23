import { mediaObjectKey } from "@softistx/alxia-media";
import { mongo } from "@/config/db";
import { PHOTO_FULL, PHOTO_KIND } from "@/modules/listings/listings.media";
import type { AuthApp } from "~/auth";
import { photoOf } from "~/listings";
import { fakeCniLines } from "~/ocr";
import { registerOf } from "~/register";

// An organisation whose agent received an item with `count` drawn photos and
// published it: the entry and its listing hold the same keys.
export async function publishedEntry(
  kit: AuthApp,
  options: {
    count?: number;
    documentType?: "CNI";
    // Which photo the OCR reads as a card, on a listing that is no document.
    idLike?: number;
    publish?: boolean;
  } = {},
) {
  const org = await registerOf(kit, "mairie-douala");
  const { agent } = org;
  const photos: string[] = [];
  for (let n = 0; n < (options.count ?? 1); n += 1) {
    photos.push(await photoOf(kit, agent.token));
  }
  const category = options.documentType ? "DOCUMENT" : "WALLET_BAG";
  const entry = await agent.services.register.intake(
    agent.viewer,
    org.organisation._id,
    {
      foundAt: new Date().toISOString().slice(0, 10),
      categoryKey: category,
      title: "Objet déposé",
      photoKeys: photos,
    },
  );
  const id = entry._id.toHexString();
  if (options.publish === false) {
    return { ...org, photos, id, listingId: "" };
  }
  for (let n = 0; n < photos.length; n += 1) {
    const card = options.documentType !== undefined || options.idLike === n;
    kit.ocr.answerOnce(card ? fakeCniLines() : []);
  }
  const published = await agent.services.register.publish(
    agent.viewer,
    org.organisation,
    id,
    {
      documentType: options.documentType ?? null,
      attributes: { colours: ["brun"], brand: null, marks: "une initiale" },
      questions: [{ prompt: "Quelle initiale est brodée ?", answer: "Z" }],
    },
  );
  await kit.auth.background.settled();
  return { ...org, photos, id, listingId: String(published.listingId) };
}

export const stored = (kit: AuthApp, key: string) =>
  kit.storage.objects.has(mediaObjectKey(PHOTO_KIND, key, PHOTO_FULL));

export const entryOf = (id: string) =>
  mongo.db.registerEntries.findFirst({ _id: id });

// What the media route answers a read of a photo made as `token`.
export async function readPhoto(kit: AuthApp, key: string, token?: string) {
  const response = await kit.app.fetch(
    new Request(`http://localhost/media/listing-photos/${key}/full`, {
      headers: {
        "x-rouvix-client": "spec",
        ...(token && { authorization: `Bearer ${token}` }),
      },
    }),
  );
  await response.body?.cancel();
  return response.status;
}
