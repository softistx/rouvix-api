import { beforeEach, describe, expect, test } from "bun:test";
import { mongo } from "@/config/db";
import { intake, type RegisterKit, registerKit } from "~/register-service";
import { RegisterService } from "./register.service";
import { RegisterAttachments } from "./register-attachments.service";

const KEY = "00000000-0000-4000-8000-000000000001";
const DOCUMENT = "00000000-0000-4000-8000-000000000002";

let kit: RegisterKit;
let register: RegisterService;
let attachments: RegisterAttachments;

beforeEach(async () => {
  kit = await registerKit();
  register = new RegisterService(mongo, kit.deps);
  attachments = new RegisterAttachments(mongo);
});

// An entry of a new organisation, its keys written as stored.
async function entryOf(n: number, slug: string) {
  const viewer = await kit.viewerAt(n);
  const org = await kit.orgOf(viewer, slug);
  const entry = await register.intake(viewer, org._id, intake());
  await mongo.db.registerEntries.raw.updateOne(
    { _id: entry._id },
    { $set: { photoKeys: [KEY] } },
  );
  return { entry, org };
}

describe("RegisterAttachments", () => {
  test("finds the entries that hold a photo, in every organisation", async () => {
    const first = await entryOf(1, "mairie-a");
    const second = await entryOf(2, "mairie-b");
    const found = await attachments.carriersOfPhoto(KEY);
    expect(found.map((one) => one.organisationId.toHexString()).sort()).toEqual(
      [first.org._id, second.org._id].map((id) => id.toHexString()).sort(),
    );
    expect(await attachments.carriersOfPhoto(DOCUMENT)).toEqual([]);
  });

  test("finds the entry a document is on, and the keys carried but by the excepted entry", async () => {
    const { entry } = await entryOf(1, "mairie-a");
    await mongo.db.registerEntries.raw.updateOne(
      { _id: entry._id },
      { $set: { documentKeys: [DOCUMENT] } },
    );
    expect((await attachments.carrierOfDocument(DOCUMENT))?._id).toEqual(
      entry._id,
    );
    expect(await attachments.carrierOfDocument(KEY)).toBeUndefined();
    expect(await attachments.documentKeysCarried([DOCUMENT, KEY])).toEqual(
      new Set([DOCUMENT]),
    );
    expect(
      await attachments.documentKeysCarried(
        [DOCUMENT],
        entry._id.toHexString(),
      ),
    ).toEqual(new Set());
  });

  test("releases deleted photos from every entry, once, raising its version", async () => {
    const first = await entryOf(1, "mairie-a");
    const second = await entryOf(2, "mairie-b");
    await attachments.releasePhotoKeys([KEY]);
    await attachments.releasePhotoKeys([KEY]);
    for (const { entry } of [first, second]) {
      const after = await mongo.db.registerEntries.findById(entry._id);
      expect(after?.photoKeys).toEqual([]);
      expect(after?.version).toBe(entry.version + 1);
    }
  });
});
