import { beforeEach, describe, expect, test } from "bun:test";
import { mongo } from "@/config/db";
import { LOW_TRUST } from "@/modules/conversations";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase } from "~/db";
import { fakeE164, signedIn } from "~/fixtures";
import { TRUST_START } from "../moderation.rules";
import { TrustService } from "./trust.service";

let kit: AuthApp;
let trust: TrustService;
let accountId: string;

beforeEach(async () => {
  await clearDatabase();
  kit = authApp();
  trust = new TrustService(mongo, {
    auth: kit.auth,
    now: () => new Date(),
  });
  accountId = (await signedIn(kit, { phone: fakeE164(1) })).account.id;
});

describe("scoreOf", () => {
  test("a new account stands at the start score", async () => {
    expect(await trust.scoreOf(accountId)).toBe(TRUST_START);
    expect(await trust.isLow(accountId)).toBe(false);
  });
});

describe("record", () => {
  test("a handover raises the score, a failed proof lowers it", async () => {
    await trust.record(accountId, { kind: "handover" });
    expect(await trust.scoreOf(accountId)).toBe(TRUST_START + 5);
    await trust.record(accountId, { kind: "failed-proof" });
    expect(await trust.scoreOf(accountId)).toBe(TRUST_START + 5 - 10);
  });

  test("reviews count their stars", async () => {
    await trust.record(accountId, { kind: "review", stars: 5 });
    expect(await trust.scoreOf(accountId)).toBeGreaterThan(TRUST_START);
  });

  test("upheld reports and a suspension take an account below the limit", async () => {
    await trust.record(accountId, { kind: "upheld-report" });
    await trust.record(accountId, { kind: "suspension" });
    expect(await trust.scoreOf(accountId)).toBeLessThan(LOW_TRUST);
    expect(await trust.isLow(accountId)).toBe(true);
  });

  test("concurrent events are all counted", async () => {
    await Promise.all(
      Array.from({ length: 4 }, () =>
        trust.record(accountId, { kind: "handover" }),
      ),
    );
    const stored = await mongo.db.trustScores.findOne({ accountId });
    expect(stored?.handovers).toBe(4);
    expect(stored?.score).toBe(TRUST_START + 20);
  });

  test("never throws when the store is down", async () => {
    const broken = new TrustService(
      {
        db: {
          trustScores: {
            raw: { findOneAndUpdate: () => Promise.reject(new Error("down")) },
          },
        },
      } as never,
      { auth: kit.auth, now: () => new Date() },
    );
    const quiet = console.error;
    console.error = () => undefined;
    await broken.record(accountId, { kind: "handover" });
    console.error = quiet;
  });
});

describe("self-heal", () => {
  test("a score older than a day is recomputed from its counters", async () => {
    await trust.record(accountId, { kind: "handover" });
    const old = new Date(Date.now() - 2 * 86_400_000);
    // A stale, wrong score: the counters say one handover.
    await mongo.db.trustScores.raw.updateOne(
      { accountId },
      { $set: { score: 3, updatedAt: old } },
    );
    expect(await trust.scoreOf(accountId)).toBe(TRUST_START + 5);
    const stored = await mongo.db.trustScores.findOne({ accountId });
    expect(stored?.score).toBe(TRUST_START + 5);
    expect(stored?.updatedAt.getTime()).toBeGreaterThan(old.getTime());
  });

  test("a fresh score is read as stored", async () => {
    await trust.record(accountId, { kind: "handover" });
    await mongo.db.trustScores.raw.updateOne(
      { accountId },
      { $set: { score: 3 } },
    );
    expect(await trust.scoreOf(accountId)).toBe(3);
  });
});

describe("refreshStale", () => {
  test("recomputes the scores not written for a day, and only those", async () => {
    await trust.record(accountId, { kind: "handover" });
    expect(await trust.refreshStale(10)).toBe(0);
    await mongo.db.trustScores.raw.updateOne(
      { accountId },
      { $set: { score: 1, updatedAt: new Date(Date.now() - 2 * 86_400_000) } },
    );
    expect(await trust.refreshStale(10)).toBe(1);
    const stored = await mongo.db.trustScores.findOne({ accountId });
    expect(stored?.score).toBe(TRUST_START + 5);
    expect(await trust.refreshStale(10)).toBe(0);
  });
});
