import { beforeEach, describe, expect, test } from "bun:test";
import type { Viewer } from "@/auth/access";
import { mongo } from "@/config/db";
import { AuditLog } from "@/modules/moderation";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase, resetConfig } from "~/db";
import { listingsAs } from "~/listings";
import { refusal } from "~/refusals";
import { publishFound } from "~/search";
import { ClaimMedia, MAX_SELFIE_VIEWS } from "./claim-media.service";

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});

const brokenAudit = () =>
  new AuditLog(
    {
      db: {
        auditLog: {
          raw: { insertOne: () => Promise.reject(new Error("down")) },
        },
      },
    } as never,
    () => new Date(),
  );

const KEY = "11111111-1111-4111-8111-111111111111";

const mediaOf = (viewer: Viewer | null, audit?: AuditLog) =>
  new ClaimMedia({
    viewer,
    access: { isOrgAgent: async () => false } as never,
    mongo,
    now: () => new Date(kit.clock.now()),
    audit: audit ?? new AuditLog(mongo, () => new Date(kit.clock.now())),
  });

async function selfieClaim(matched: boolean | null) {
  const finder = await listingsAs(kit, 1);
  const claimant = await listingsAs(kit, 2);
  const listing = await publishFound(finder);
  await mongo.db.claims.create({
    listingId: listing._id,
    claimantId: claimant.viewer.id,
    status: "PENDING",
    answers: [],
    digitsMatched: matched,
    selfieKey: KEY,
  });
  return { finder, claimant };
}

describe("mayRead", () => {
  test("the listing's finder reads a matched selfie, and the read is noted", async () => {
    const { finder } = await selfieClaim(true);
    expect(await mediaOf(finder.viewer).mayRead(KEY)).toBe(true);
    const claim = await mongo.db.claims.findFirst({ selfieKey: KEY });
    expect(claim?.selfieViews).toMatchObject([{ accountId: finder.viewer.id }]);
    expect(await mongo.db.auditLog.find({}).toArray()).toMatchObject([
      { actorId: finder.viewer.id, action: "selfie.read", targetType: "claim" },
    ]);
  });

  test("a selfie read fails closed when the audit line cannot be written", async () => {
    const { finder } = await selfieClaim(true);
    const quiet = console.error;
    console.error = () => undefined;
    const error = await refusal(
      mediaOf(finder.viewer, brokenAudit()).mayRead(KEY),
    );
    console.error = quiet;
    expect(error.extensions["code"]).toBe("auth.errors.unavailable");
    expect(
      (await mongo.db.claims.findFirst({ selfieKey: KEY }))?.selfieViews,
    ).toEqual([]);
  });

  test("the claimant, a visitor and a stranger read nothing", async () => {
    const { claimant } = await selfieClaim(true);
    const stranger = await listingsAs(kit, 3);
    expect(await mediaOf(claimant.viewer).mayRead(KEY)).toBe(false);
    expect(await mediaOf(null).mayRead(KEY)).toBe(false);
    expect(await mediaOf(stranger.viewer).mayRead(KEY)).toBe(false);
    expect(
      (await mongo.db.claims.findFirst({ selfieKey: KEY }))?.selfieViews,
    ).toEqual([]);
  });

  test("a selfie whose digits did not match, or were not checked, is never read", async () => {
    const { finder } = await selfieClaim(false);
    expect(await mediaOf(finder.viewer).mayRead(KEY)).toBe(false);
    await mongo.db.claims.updateMany(
      { _id: { $exists: true } },
      { digitsMatched: null },
    );
    expect(await mediaOf(finder.viewer).mayRead(KEY)).toBe(false);
  });

  test("an unknown key is refused, and the audit keeps the last reads", async () => {
    const { finder } = await selfieClaim(true);
    expect(await mediaOf(finder.viewer).mayRead("nothing")).toBe(false);
    for (let i = 0; i < MAX_SELFIE_VIEWS + 2; i++) {
      await mediaOf(finder.viewer).mayRead(KEY);
    }
    expect(
      (await mongo.db.claims.findFirst({ selfieKey: KEY }))?.selfieViews,
    ).toHaveLength(MAX_SELFIE_VIEWS);
  });
});
