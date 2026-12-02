import { beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import { mongo } from "@/config/db";
import { clearDatabase } from "~/db";
import { HandoversRetention } from "./handovers-retention.service";

const F = "11111111-0000-7000-8000-111111111111";
const C = "22222222-0000-7000-8000-222222222222";
const NOW = new Date("2026-12-01T12:00:00Z");
const minutesBefore = (n: number) => new Date(NOW.getTime() - n * 60_000);

let listingStatus: string;
let settled: Array<{ id: string; tell: boolean }>;

const job = () =>
  new HandoversRetention(mongo, {
    listings: { find: async () => ({ status: listingStatus }) as never },
    handovers: {
      settle: async (_viewer, handover, options) => {
        settled.push({
          id: handover._id.toHexString(),
          tell: options?.tell ?? true,
        });
      },
    },
    viewer: { id: "system" } as unknown as Viewer,
    now: () => NOW,
  });

const handover = (confirmedMinutesAgo: number, status = "CONFIRMED") =>
  mongo.db.handovers.create({
    conversationId: new ObjectId(),
    listingId: new ObjectId(),
    claimId: new ObjectId(),
    finderId: F,
    claimantId: C,
    status,
    safePlaceId: new ObjectId(),
    placeName: "Commissariat",
    placeCity: "Douala",
    at: minutesBefore(confirmedMinutesAgo),
    confirmedAt: minutesBefore(confirmedMinutesAgo),
  } as never);

beforeEach(async () => {
  await clearDatabase();
  listingStatus = "CLAIMED";
  settled = [];
});

describe("settleConfirmed", () => {
  test("settles a confirmed handover whose listing is still claimed, without telling again", async () => {
    const done = await handover(10);
    expect(await job().settleConfirmed()).toBe(1);
    expect(settled).toEqual([{ id: done._id.toHexString(), tell: false }]);
  });

  test("leaves a fresh confirm to its own request, and a settled listing alone", async () => {
    await handover(1);
    expect(await job().settleConfirmed()).toBe(0);
    await handover(30);
    listingStatus = "CLOSED";
    expect(await job().settleConfirmed()).toBe(0);
    expect(settled).toEqual([]);
  });

  test("an unconfirmed handover is not settled", async () => {
    await handover(30, "AGREED");
    expect(await job().settleConfirmed()).toBe(0);
  });
});
