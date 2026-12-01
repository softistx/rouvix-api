import { beforeEach, describe, expect, test } from "bun:test";
import { mongo } from "@/config/db";
import { type AuthApp, authApp } from "~/auth";
import { selfieOf } from "~/claims";
import { clearDatabase, resetConfig } from "~/db";
import { listingsAs } from "~/listings";
import { afterDays, retentionOf } from "~/retention";
import { publishFound } from "~/search";
import { ClaimsRetention } from "./claims-retention.service";

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});

type Me = Awaited<ReturnType<typeof listingsAs>>;

async function pendingClaim(finder: Me, claimant: Me) {
  const open = await publishFound(finder);
  const listing = await mongo.db.listings.findById(open._id.toHexString());
  if (listing === undefined) throw new Error("no listing");
  const claim = await claimant.services.claims.create(
    claimant.viewer,
    listing,
    { answers: ["Z"] },
  );
  return { listing, claim };
}

const heldKeys = (key: string) =>
  [...kit.storage.objects.keys()].filter((k) => k.includes(key));

describe("accepts", () => {
  test("an accepted claim whose listing is still open after a minute goes back to pending", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const { claim } = await pendingClaim(finder, claimant);
    const { retention } = retentionOf(kit, finder);
    await mongo.db.claims.updateMany(
      { _id: claim._id },
      { status: "ACCEPTED", decidedAt: new Date(kit.clock.now()) },
    );
    expect(await retention.run("accepts")).toBe(0);
    kit.clock.advance(61_000);
    expect(await retention.run("accepts")).toBe(1);
    expect(await retention.run("accepts")).toBe(0);
    const after = await mongo.db.claims.findById(claim._id.toHexString());
    expect(after).toMatchObject({ status: "PENDING", decidedAt: null });
  });

  test("an accept that went through (listing claimed) is left alone", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const { listing, claim } = await pendingClaim(finder, claimant);
    const { retention } = retentionOf(kit, finder);
    await finder.services.claims.decide(finder.viewer, claim, "ACCEPTED");
    await kit.auth.background.settled();
    kit.clock.advance(120_000);
    expect(await retention.run("accepts")).toBe(0);
    const after = await mongo.db.listings.findById(listing._id.toHexString());
    expect(after?.status).toBe("CLAIMED");
  });
});

describe("selfies", () => {
  test("the selfie of a rejected claim is deleted and its key dropped", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const { claim } = await pendingClaim(finder, claimant);
    const key = await selfieOf(kit, claimant);
    expect(heldKeys(key).length).toBeGreaterThan(0);
    await mongo.db.claims.updateMany(
      { _id: claim._id },
      { selfieKey: key, status: "REJECTED" },
    );
    const { retention } = retentionOf(kit, finder);
    expect(await retention.run("selfies")).toBeGreaterThan(0);
    expect(heldKeys(key)).toEqual([]);
    const after = await mongo.db.claims.findById(claim._id.toHexString());
    expect(after?.selfieKey).toBeNull();
    expect(await retention.run("selfies")).toBe(0);
  });

  test("an upload no claim took is deleted after a day, not before", async () => {
    const claimant = await listingsAs(kit, 2);
    const key = await selfieOf(kit, claimant);
    const { retention } = retentionOf(kit, claimant);
    kit.clock.advance(3_600_000);
    expect(await retention.run("selfies")).toBe(0);
    expect(heldKeys(key).length).toBeGreaterThan(0);
    afterDays(kit, 1);
    expect(await retention.run("selfies")).toBe(1);
    expect(heldKeys(key)).toEqual([]);
  });

  test("a live claim on a listing that ended is settled, its selfie gone", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const { listing, claim } = await pendingClaim(finder, claimant);
    const key = await selfieOf(kit, claimant);
    await mongo.db.claims.updateMany({ _id: claim._id }, { selfieKey: key });
    await mongo.db.listings.updateMany(
      { _id: listing._id },
      { status: "CLOSED" },
    );
    const { retention } = retentionOf(kit, finder);
    await retention.run("selfies");
    expect(heldKeys(key)).toEqual([]);
    const after = await mongo.db.claims.findById(claim._id.toHexString());
    expect(after?.selfieKey).toBeNull();
    expect(after?.status).toBe("EXPIRED");
  });
});

describe("races and failures", () => {
  test("an accept that lands during the revert is put back", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const { listing, claim } = await pendingClaim(finder, claimant);
    const decidedAt = new Date(kit.clock.now());
    await mongo.db.claims.updateMany(
      { _id: claim._id },
      { status: "ACCEPTED", decidedAt },
    );
    kit.clock.advance(120_000);
    const sweep = new ClaimsRetention(mongo, {
      listings: {
        ...finder.services.listings,
        orphanUploads: finder.services.listings.orphanUploads.bind(
          finder.services.listings,
        ),
        find: (() => {
          let reads = 0;
          return async (id: string) => {
            reads += 1;
            const real = await mongo.db.listings.findById(id);
            if (reads === 1) {
              await mongo.db.listings.updateMany(
                { _id: listing._id },
                { status: "CLAIMED" },
              );
              return real;
            }
            return mongo.db.listings.findById(id);
          };
        })(),
      } as never,
      claims: finder.services.claims,
      now: () => new Date(kit.clock.now()),
    });
    expect(await sweep.revertStaleAccepts()).toBe(0);
    const after = await mongo.db.claims.findById(claim._id.toHexString());
    expect(after).toMatchObject({ status: "ACCEPTED", decidedAt });
  });

  test("a failing bucket keeps the selfie key and counts nothing", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const { claim } = await pendingClaim(finder, claimant);
    const key = await selfieOf(kit, claimant);
    await mongo.db.claims.updateMany(
      { _id: claim._id },
      { selfieKey: key, status: "REJECTED" },
    );
    const sweep = new ClaimsRetention(mongo, {
      listings: finder.services.listings,
      claims: { settle: async () => {}, dropSelfie: async () => false },
      now: () => new Date(kit.clock.now()),
    });
    expect(await sweep.sweepSelfies()).toBe(0);
    const after = await mongo.db.claims.findById(claim._id.toHexString());
    expect(after?.selfieKey).toBe(key);
    expect(heldKeys(key).length).toBeGreaterThan(0);
  });
});

describe("orphan selfies", () => {
  test("live claims and failing deletes beyond a page do not hide a later orphan", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const { claim } = await pendingClaim(finder, claimant);
    const keys = [
      await selfieOf(kit, claimant),
      await selfieOf(kit, claimant),
      await selfieOf(kit, claimant),
    ].sort();
    const [live, stuck, orphan] = keys as [string, string, string];
    await mongo.db.claims.updateMany({ _id: claim._id }, { selfieKey: live });
    kit.clock.advance(2 * 24 * 60 * 60 * 1000);
    const dropped: string[] = [];
    const sweep = new ClaimsRetention(mongo, {
      listings: finder.services.listings,
      claims: {
        settle: async () => {},
        dropSelfie: async (key: string) => {
          if (key === stuck) return false;
          dropped.push(key);
          return true;
        },
      },
      now: () => new Date(kit.clock.now()),
      page: 1,
    });
    expect(await sweep.sweepSelfies()).toBe(1);
    expect(dropped).toEqual([orphan]);
  });
});
