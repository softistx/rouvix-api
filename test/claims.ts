import { expect } from "bun:test";
import type { AuthApp } from "~/auth";
import { jpegOf } from "~/images";
import { documentContent, type listingsAs, photoOf } from "~/listings";
import { FAKE_CNI, fakeCniLines } from "~/ocr";

type Me = Awaited<ReturnType<typeof listingsAs>>;

// A found ID document (a fake CNI, ending "5846") published by `finder`; its
// id once its photo is checked and the listing is open.
export async function foundCni(kit: AuthApp, finder: Me) {
  kit.ocr.answer(fakeCniLines(FAKE_CNI.number));
  const key = await photoOf(kit, finder.token);
  const listing = await finder.listings.declare(
    finder.viewer,
    {
      ...documentContent({ photoKeys: [key] }),
      kind: "FOUND",
      publish: true,
    },
    null,
  );
  await kit.auth.background.settled();
  return listing._id.toHexString();
}

// A selfie uploaded to `/media/claim-selfies` as `me`; its key.
export async function selfieOf(kit: AuthApp, me: Me) {
  const bytes = await jpegOf(900, 900);
  const response = await kit.app.fetch(
    new Request("http://localhost/media/claim-selfies", {
      method: "PUT",
      headers: {
        "content-type": "image/jpeg",
        "content-length": String(bytes.length),
        authorization: `Bearer ${me.token}`,
        "x-rouvix-client": "spec",
      },
      body: bytes as BodyInit,
    }),
  );
  expect(response.status).toBe(200);
  return ((await response.json()) as { key: string }).key;
}
