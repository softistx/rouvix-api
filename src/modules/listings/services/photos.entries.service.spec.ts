import { beforeEach, describe, expect, test } from "bun:test";
import type { AuthApp } from "~/auth";
import { authApp } from "~/auth";
import { clearDatabase, resetConfig } from "~/db";
import { foundContent, lostContent } from "~/listings";
import { registerOf } from "~/register";
import { entryOf, publishedEntry, readPhoto, stored } from "~/register-photos";
import { afterDays, retentionOf } from "~/retention";

// A register entry and the listing published from it share photo keys: what
// the listing lets go of must not leave the entry with keys that answer 404.

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});

const removed = async (world: Awaited<ReturnType<typeof publishedEntry>>) =>
  world.agent.listings.remove(world.agent.viewer, world.listingId);

const closed = async (world: Awaited<ReturnType<typeof publishedEntry>>) =>
  world.agent.listings.close(world.agent.viewer, world.listingId, "RECOVERED");

// Breaks the bucket's delete while `run` runs.
async function failingDeletes(run: () => Promise<unknown>) {
  const original = kit.storage.bucket.delete;
  const logged = console.error;
  kit.storage.bucket.delete = async () => {
    throw new Error("bucket down");
  };
  console.error = () => {};
  try {
    await run();
  } finally {
    kit.storage.bucket.delete = original;
    console.error = logged;
  }
}

describe("an object's photos the listing lets go of", () => {
  test("a removed listing leaves them to the entry", async () => {
    const world = await publishedEntry(kit);
    await removed(world);
    const [key = ""] = world.photos;
    expect(stored(kit, key)).toBe(true);
    expect((await entryOf(world.id))?.photoKeys).toEqual([key]);
  });

  test("a photo an update drops stays for the entry", async () => {
    const world = await publishedEntry(kit, { count: 2 });
    const [first = "", second = ""] = world.photos;
    const listing = await world.agent.listings.find(world.listingId);
    await world.agent.listings.update(
      world.agent.viewer,
      world.listingId,
      foundContent({ photoKeys: [first] }),
      listing?.version ?? 0,
      false,
    );
    expect(stored(kit, second)).toBe(true);
    expect((await entryOf(world.id))?.photoKeys).toEqual([first, second]);
  });

  test("after removal the agents read it, and nobody else", async () => {
    const world = await publishedEntry(kit);
    const other = await registerOf(kit, "mairie-yaounde", 3);
    await removed(world);
    const [key = ""] = world.photos;
    expect(await readPhoto(kit, key, world.agent.token)).toBe(200);
    expect(await readPhoto(kit, key, world.admin.token)).toBe(200);
    for (const token of [undefined, other.admin.token, other.agent.token]) {
      expect(await readPhoto(kit, key, token)).toBe(404);
    }
  });
});

describe("an ID photo the listing lets go of", () => {
  test("a closed ID listing takes it from the bucket and from the entry", async () => {
    const world = await publishedEntry(kit, { documentType: "CNI" });
    const before = await entryOf(world.id);
    await closed(world);
    expect(stored(kit, world.photos[0] ?? "")).toBe(false);
    const after = await entryOf(world.id);
    expect(after?.photoKeys).toEqual([]);
    expect(after?.version).toBe((before?.version ?? 0) + 1);
  });

  test("an ID-like photo of an object goes, the other one stays", async () => {
    const world = await publishedEntry(kit, { count: 2, idLike: 0 });
    const [card = "", other = ""] = world.photos;
    await closed(world);
    expect(stored(kit, card)).toBe(false);
    expect(stored(kit, other)).toBe(true);
    expect((await entryOf(world.id))?.photoKeys).toEqual([other]);
  });

  test("an agent's edit read before the release is refused as stale", async () => {
    const world = await publishedEntry(kit, { documentType: "CNI" });
    const before = await entryOf(world.id);
    await closed(world);
    const edit = world.agent.services.register.edit(
      world.agent.viewer,
      world.organisation._id,
      world.id,
      { storage: { shelf: "B", box: "1" } },
      before?.version ?? 0,
    );
    await expect(edit).rejects.toMatchObject({
      extensions: { code: "register.errors.stale-version" },
    });
  });
});

describe("the retention jobs", () => {
  test("an expired object listing keeps the photo, and the sweep finds nothing", async () => {
    const world = await publishedEntry(kit);
    const { retention } = retentionOf(kit, world.agent);
    afterDays(kit, 91);
    expect(await retention.run("expiry")).toBe(1);
    expect(stored(kit, world.photos[0] ?? "")).toBe(true);
    expect((await entryOf(world.id))?.photoKeys).toEqual(world.photos);
    expect(await retention.run("id-data")).toBe(0);
  });

  test("a failed delete keeps the entry's key, and the sweep finishes", async () => {
    const world = await publishedEntry(kit, { documentType: "CNI" });
    const { retention } = retentionOf(kit, world.agent);
    afterDays(kit, 91);
    await failingDeletes(() => retention.run("expiry"));
    expect(stored(kit, world.photos[0] ?? "")).toBe(true);
    expect((await entryOf(world.id))?.photoKeys).toEqual(world.photos);
    expect(await retention.run("id-data")).toBe(1);
    expect(stored(kit, world.photos[0] ?? "")).toBe(false);
    expect((await entryOf(world.id))?.photoKeys).toEqual([]);
    expect(await retention.run("id-data")).toBe(0);
  });
});

describe("a photo an entry's edit drops", () => {
  const drop = async (world: Awaited<ReturnType<typeof publishedEntry>>) => {
    const entry = await entryOf(world.id);
    await world.agent.services.register.edit(
      world.agent.viewer,
      world.organisation._id,
      world.id,
      { photoKeys: [] },
      entry?.version ?? 0,
    );
  };

  test("is deleted when nothing else holds it", async () => {
    const world = await publishedEntry(kit, { publish: false });
    await drop(world);
    expect(stored(kit, world.photos[0] ?? "")).toBe(false);
  });

  test("stays while another entry holds it", async () => {
    const world = await publishedEntry(kit, { publish: false });
    await world.agent.services.register.intake(
      world.agent.viewer,
      world.organisation._id,
      {
        foundAt: new Date().toISOString().slice(0, 10),
        categoryKey: "BAG",
        title: "Même photo",
        photoKeys: world.photos,
      },
    );
    await drop(world);
    expect(stored(kit, world.photos[0] ?? "")).toBe(true);
  });

  test("stays while a listing holds it", async () => {
    const world = await publishedEntry(kit, { publish: false });
    await world.agent.listings.declare(
      world.agent.viewer,
      { ...lostContent({ photoKeys: world.photos }), kind: "LOST" },
      null,
    );
    await drop(world);
    expect(stored(kit, world.photos[0] ?? "")).toBe(true);
  });
});
