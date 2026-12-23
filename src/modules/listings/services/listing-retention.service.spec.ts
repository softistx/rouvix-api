import { beforeEach, describe, expect, test } from "bun:test";
import { mongo } from "@/config/db";
import { SYSTEM_ACTOR } from "@/shared/actors";
import { type AuthApp, authApp } from "~/auth";
import { foundCni } from "~/claims";
import { clearDatabase, resetConfig } from "~/db";
import { listingsAs } from "~/listings";
import { afterDays, retentionOf } from "~/retention";
import { publishFound } from "~/search";
import { ListingRetention } from "./listing-retention.service";

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});

const noticesOf = (kind: string) =>
  mongo.db.notifyNotices.findMany({ filter: { type: kind } as never });

describe("remind", () => {
  test("tells the author once, 7 days before the expiry, and not again", async () => {
    const me = await listingsAs(kit);
    const { retention } = retentionOf(kit, me);
    await publishFound(me);
    afterDays(kit, 60);
    expect(await retention.run("expiry-reminder")).toBe(0);
    afterDays(kit, 24);
    expect(await retention.run("expiry-reminder")).toBe(1);
    expect(await retention.run("expiry-reminder")).toBe(0);
    await kit.auth.background.settled();
    expect(await noticesOf("EXPIRY")).toHaveLength(1);
  });

  test("an extension clears the mark, so the next expiry is announced again", async () => {
    const me = await listingsAs(kit);
    const { retention } = retentionOf(kit, me);
    const open = await publishFound(me);
    afterDays(kit, 84);
    await retention.run("expiry-reminder");
    await me.listings.extend(me.viewer, open._id.toHexString());
    const after = await me.listings.find(open._id.toHexString());
    expect(after?.expiryReminderAt).toBeNull();
    expect(await retention.run("expiry-reminder")).toBe(0);
    afterDays(kit, 90);
    expect(await retention.run("expiry-reminder")).toBe(1);
  });
});

describe("expire", () => {
  test("an ID document past 90 days expires and its keys are gone from the bucket", async () => {
    const me = await listingsAs(kit);
    const { retention } = retentionOf(kit, me);
    const id = await foundCni(kit, me);
    const before = await me.listings.find(id);
    expect(before?.photos.length).toBeGreaterThan(0);
    expect(before?.idFields).not.toBeNull();
    const keys = before?.photos.flatMap((p) => [p.key, p.blurredKey ?? ""]);
    afterDays(kit, 91);
    expect(await retention.run("expiry")).toBe(1);
    const after = await me.listings.find(id);
    expect(after).toMatchObject({ status: "EXPIRED", idFields: null });
    expect(after?.photos).toEqual([]);
    for (const key of keys ?? []) {
      if (key === "") continue;
      expect([...kit.storage.objects.keys()].some((k) => k.includes(key))).toBe(
        false,
      );
    }
    expect(await retention.run("expiry")).toBe(0);
  });

  test("an extension that wins the race leaves the listing open", async () => {
    const me = await listingsAs(kit);
    const { retention } = retentionOf(kit, me);
    const open = await publishFound(me);
    const id = open._id.toHexString();
    afterDays(kit, 89);
    await me.listings.extend(me.viewer, id);
    afterDays(kit, 2);
    expect(await retention.run("expiry")).toBe(0);
    expect((await me.listings.find(id))?.status).toBe("OPEN");
  });

  test("two runs overlapping expire a listing once", async () => {
    const me = await listingsAs(kit);
    const { retention } = retentionOf(kit, me);
    await publishFound(me);
    afterDays(kit, 91);
    const counts = await Promise.all([
      retention.run("expiry"),
      retention.run("expiry"),
    ]);
    expect(counts[0] + counts[1]).toBe(1);
  });
});

describe("id-unclaimed", () => {
  test("flags a found ID document unclaimed after 30 days, once, and tells its finder", async () => {
    const me = await listingsAs(kit);
    const { retention } = retentionOf(kit, me);
    const id = await foundCni(kit, me);
    afterDays(kit, 29);
    expect(await retention.run("id-unclaimed")).toBe(0);
    afterDays(kit, 2);
    expect(await retention.run("id-unclaimed")).toBe(1);
    expect(await retention.run("id-unclaimed")).toBe(0);
    const flagged = await me.listings.find(id);
    expect(flagged?.unclaimedId?.flaggedAt).toBeInstanceOf(Date);
    await kit.auth.background.settled();
    expect(await noticesOf("ID_UNCLAIMED")).toHaveLength(1);
  });
});

describe("id-data", () => {
  test("an ended listing that still holds ID data has it deleted, keys included", async () => {
    const me = await listingsAs(kit);
    const { retention } = retentionOf(kit, me);
    const id = await foundCni(kit, me);
    const before = await me.listings.find(id);
    const objects = [...kit.storage.objects.keys()];
    expect(objects.length).toBeGreaterThan(0);
    await mongo.db.listings.raw.updateOne(
      { _id: (before as NonNullable<typeof before>)._id },
      { $set: { status: "CLOSED" } },
    );
    expect(await retention.run("id-data")).toBe(1);
    const after = await me.listings.find(id);
    expect(after).toMatchObject({ idFields: null, photos: [] });
    expect(kit.storage.objects.size).toBe(0);
    expect(await retention.run("id-data")).toBe(0);
  });
});

describe("expire, write first", () => {
  test("an extension landing after the read leaves the listing open and its photos in the bucket", async () => {
    const me = await listingsAs(kit);
    const id = await foundCni(kit, me);
    const objects = kit.storage.objects.size;
    expect(objects).toBeGreaterThan(0);
    afterDays(kit, 91);
    const system = mongo.as(SYSTEM_ACTOR);
    const original = system.db.listings.findMany.bind(system.db.listings);
    let extended = false;
    system.db.listings.findMany = (async (
      ...args: Parameters<typeof original>
    ) => {
      const rows = await original(...args);
      if (!extended) {
        extended = true;
        await mongo.db.listings.raw.updateOne(
          { expiresAt: { $ne: null } },
          {
            $set: {
              expiresAt: new Date(kit.clock.now().getTime() + 86_400_000 * 30),
            },
          },
        );
      }
      return rows;
    }) as never;
    const sweep = new ListingRetention(system, {
      photos: me.services.photos,
      claims: me.services.claims,
      safePlaces: me.services.safePlaces,
      notifier: me.services.notifier,
      now: () => new Date(kit.clock.now()),
    });
    expect(await sweep.expire()).toBe(0);
    const after = await me.listings.find(id);
    expect(after?.status).toBe("OPEN");
    expect(after?.idFields).not.toBeNull();
    expect(kit.storage.objects.size).toBe(objects);
  });

  test("a photo added after the read is discarded and dropped with the others", async () => {
    const me = await listingsAs(kit);
    const id = await foundCni(kit, me);
    afterDays(kit, 91);
    const late = "00000000-0000-4000-8000-0000000000aa";
    const system = mongo.as(SYSTEM_ACTOR);
    const original = system.db.listings.findMany.bind(system.db.listings);
    let added = false;
    system.db.listings.findMany = (async (
      ...args: Parameters<typeof original>
    ) => {
      const rows = await original(...args);
      if (!added) {
        added = true;
        await mongo.db.listings.raw.updateOne({ expiresAt: { $ne: null } }, {
          $push: {
            photos: { key: late, status: "READY", blurredKey: null },
          },
        } as never);
      }
      return rows;
    }) as never;
    const seen: string[] = [];
    const sweep = new ListingRetention(system, {
      photos: {
        discard: async (photos) => {
          seen.push(...photos.map((photo) => photo.key));
          return 0;
        },
      },
      claims: me.services.claims,
      safePlaces: me.services.safePlaces,
      notifier: me.services.notifier,
      now: () => new Date(kit.clock.now()),
    });
    expect(await sweep.expire()).toBe(1);
    expect(seen).toContain(late);
    const after = await me.listings.find(id);
    expect(after?.photos).toEqual([]);
  });

  test("a failing delete leaves the listing expired with its keys, and id-data finishes it", async () => {
    const me = await listingsAs(kit);
    const id = await foundCni(kit, me);
    afterDays(kit, 91);
    const stuck = new ListingRetention(mongo, {
      photos: { discard: async () => 1 },
      claims: me.services.claims,
      safePlaces: me.services.safePlaces,
      notifier: me.services.notifier,
      now: () => new Date(kit.clock.now()),
    });
    expect(await stuck.expire()).toBe(1);
    const held = await me.listings.find(id);
    expect(held?.status).toBe("EXPIRED");
    expect(held?.photos.length).toBeGreaterThan(0);
    expect(held?.idFields).not.toBeNull();
    expect(kit.storage.objects.size).toBeGreaterThan(0);
    const { retention } = retentionOf(kit, me);
    expect(await retention.run("id-data")).toBe(1);
    const done = await me.listings.find(id);
    expect(done).toMatchObject({
      photos: [],
      idFields: null,
      idNumberHash: null,
      idHolderHash: null,
      idLast4Hash: null,
    });
    expect(kit.storage.objects.size).toBe(0);
  });
});

describe("removal", () => {
  test("a removed ID document keeps no key, field or hash", async () => {
    const me = await listingsAs(kit);
    const id = await foundCni(kit, me);
    expect(kit.storage.objects.size).toBeGreaterThan(0);
    await me.listings.remove(me.viewer, id);
    await kit.auth.background.settled();
    const after = await mongo.db.listings.findById(id);
    expect(after).toMatchObject({
      photos: [],
      idFields: null,
      idNumberHash: null,
      idHolderHash: null,
      idLast4Hash: null,
    });
    expect(kit.storage.objects.size).toBe(0);
  });
});
