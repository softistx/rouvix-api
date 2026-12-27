import { beforeEach, describe, expect, test } from "bun:test";
import { mediaObjectKey } from "@softistx/alxia-media";
import type { Viewer } from "@/auth/access";
import { mongo } from "@/config/db";
import { memoryBucket } from "~/bucket";
import { clearDatabase } from "~/db";
import { DOCUMENT_KIND, LOGO_KIND } from "../organisations.media";
import { OrganisationLogos } from "./organisation-logos.service";

// Which upload may become an organisation's logo, and the removal of those none
// wears: a worn logo is never removed, however old.

const HOUR = 3_600_000;
const viewer = { id: crypto.randomUUID() } as Viewer;
let storage: ReturnType<typeof memoryBucket>;
let clock: number;

const uploads = {
  upload: (key: string) => mongo.db.listingUploads.findById(key),
  orphanUploads: (
    kind: string,
    before: Date,
    after: string | null,
    limit: number,
  ) =>
    mongo.db.listingUploads.findMany({
      filter: {
        kind,
        createdAt: { $lte: before },
        ...(after !== null && { _id: { $gt: after } }),
      },
      sort: { _id: 1 },
      limit,
    }),
  dropUpload: async (key: string) => {
    await mongo.db.listingUploads.raw.deleteOne({ _id: key as never });
  },
};

const logos = (bucket = storage.bucket) =>
  new OrganisationLogos(mongo, {
    uploads: uploads as never,
    bucket,
    now: () => new Date(clock),
    page: 1,
  });

const objectOf = (key: string) => mediaObjectKey(LOGO_KIND, key, "full");

const uploaded = async (kind = LOGO_KIND, accountId = viewer.id) => {
  const key = crypto.randomUUID();
  await mongo.db.listingUploads.create({
    _id: key,
    accountId,
    kind,
    contentType: "image/webp",
    size: 10,
  });
  await storage.bucket.put({ key: objectOf(key) }, new Uint8Array([1]));
  return key;
};

const wears = (slug: string, logoKey: string) =>
  mongo.db.organisations.create({
    name: slug,
    slug,
    kind: "TOWN_HALL",
    city: "Douala",
    countryCode: "CM",
    logoKey,
  });

const has = async (key: string) =>
  storage.objects.has(objectOf(key)) &&
  (await mongo.db.listingUploads.findById(key)) !== undefined;

beforeEach(async () => {
  await clearDatabase();
  storage = memoryBucket();
  clock = Date.now();
});

describe("attachable", () => {
  test("the viewer's own recent upload of the kind, worn by nobody", async () => {
    expect(await logos().attachable(viewer, await uploaded())).toBe(true);
  });

  test("not an unknown, another kind's, another account's or a worn one", async () => {
    const worn = await uploaded();
    await wears("mairie", worn);
    for (const key of [
      crypto.randomUUID(),
      await uploaded(DOCUMENT_KIND),
      await uploaded(LOGO_KIND, crypto.randomUUID()),
      worn,
    ]) {
      expect(await logos().attachable(viewer, key)).toBe(false);
    }
  });

  test("not one uploaded 12 hours ago", async () => {
    const key = await uploaded();
    clock += 12 * HOUR + 60_000;
    expect(await logos().attachable(viewer, key)).toBe(false);
  });
});

describe("drop", () => {
  test("removes the object and the row, and leaves a worn logo", async () => {
    const [free, worn] = [await uploaded(), await uploaded()];
    await wears("mairie", worn);
    expect(await logos().drop(free)).toBe(true);
    expect(await logos().drop(worn)).toBe(false);
    expect(await has(free)).toBe(false);
    expect(await has(worn)).toBe(true);
  });

  test("keeps the row when the bucket fails, for the sweep", async () => {
    const key = await uploaded();
    const down = { delete: () => Promise.reject(new Error("down")) };
    const quiet = console.error;
    console.error = () => undefined;
    expect(await logos(down as never).drop(key)).toBe(false);
    console.error = quiet;
    expect(await has(key)).toBe(true);
  });
});

describe("sweepOrphans", () => {
  test("takes the logos nobody wears after a day, never a worn one nor another kind", async () => {
    const orphans = [await uploaded(), await uploaded()];
    const worn = await uploaded();
    const archivedWorn = await uploaded();
    const document = await uploaded(DOCUMENT_KIND);
    await wears("mairie", worn);
    const archived = await wears("fermee", archivedWorn);
    await mongo.db.organisations.raw.updateOne(
      { _id: archived._id },
      { $set: { deletedAt: new Date() } },
    );

    clock += 23 * HOUR;
    expect(await logos().sweepOrphans()).toBe(0);
    clock += 400 * 24 * HOUR;
    expect(await logos().sweepOrphans()).toBe(2);

    for (const key of orphans) expect(await has(key)).toBe(false);
    expect(await has(worn)).toBe(true);
    expect(await has(archivedWorn)).toBe(true);
    expect(await mongo.db.listingUploads.findById(document)).toBeDefined();
  });
});
