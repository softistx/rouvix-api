import { beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { mongo } from "@/config/db";
import { clearDatabase } from "~/db";
import { RegisterRetention } from "./register-retention.service";

const NOW = new Date("2026-12-01T12:00:00Z");
const daysBefore = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

const orgA = new ObjectId();
const orgB = new ObjectId();

beforeEach(clearDatabase);

function entry(
  organisationId: ObjectId,
  number: number,
  receivedDaysAgo: number,
  status: "STORED" | "PUBLISHED" | "DESTROYED" | "HANDED_OVER" = "STORED",
) {
  return mongo.db.registerEntries.create({
    organisationId,
    number,
    receivedAt: daysBefore(receivedDaysAgo),
    foundAt: daysBefore(receivedDaysAgo),
    categoryKey: "PHONE",
    title: `Objet ${number}`,
    status,
  } as never);
}

const job = (delays: Array<{ _id: ObjectId; destructionDelayDays: number }>) =>
  new RegisterRetention(mongo, {
    organisations: { destructionDelays: async () => delays },
    now: () => NOW,
  });

describe("proposeDestructions", () => {
  test("proposes the items kept past their organisation's delay, never destroys them", async () => {
    const old = await entry(orgA, 1, 200);
    const fresh = await entry(orgA, 2, 10);
    const retention = job([{ _id: orgA, destructionDelayDays: 180 }]);
    expect(await retention.proposeDestructions()).toBe(1);
    const after = await mongo.db.registerEntries.findById(
      old._id.toHexString(),
    );
    expect(after).toMatchObject({
      status: "STORED",
      destructionProposedAt: NOW,
    });
    const kept = await mongo.db.registerEntries.findById(
      fresh._id.toHexString(),
    );
    expect(kept?.destructionProposedAt).toBeNull();
  });

  test("each organisation has its own delay, and a proposal is made once", async () => {
    await entry(orgA, 1, 100);
    await entry(orgB, 1, 100);
    const retention = job([
      { _id: orgA, destructionDelayDays: 90 },
      { _id: orgB, destructionDelayDays: 365 },
    ]);
    expect(await retention.proposeDestructions()).toBe(1);
    expect(await retention.proposeDestructions()).toBe(0);
    const b = await mongo.db.registerEntries.findOne({ organisationId: orgB });
    expect(b?.destructionProposedAt).toBeNull();
  });

  test("items already handed over or destroyed are not proposed", async () => {
    await entry(orgA, 1, 400, "HANDED_OVER");
    await entry(orgA, 2, 400, "DESTROYED");
    await entry(orgA, 3, 400, "PUBLISHED");
    const retention = job([{ _id: orgA, destructionDelayDays: 90 }]);
    expect(await retention.proposeDestructions()).toBe(1);
  });
});
