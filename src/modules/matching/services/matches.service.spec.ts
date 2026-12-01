import { beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { mongo } from "@/config/db";
import { clearDatabase } from "~/db";
import { MatchesService } from "./matches.service";

let clock: number;
const service = () => new MatchesService(mongo, () => new Date(clock));

beforeEach(async () => {
  await clearDatabase();
  clock = Date.UTC(2026, 11, 1);
});

const scored = { score: 0.9, reasons: [] };

describe("settleFound", () => {
  test("claims every pair of the found listing once, keeping the first instant", async () => {
    const found = new ObjectId();
    const s = service();
    await s.create(new ObjectId(), found, scored);
    await s.create(new ObjectId(), found, scored);
    await s.settleFound(found);
    const first = await mongo.db.matches.findMany({
      filter: { foundId: found },
      limit: 10,
    });
    expect(first.map((m) => m.claimedAt?.getTime())).toEqual([clock, clock]);
    clock += 86_400_000;
    await s.settleFound(found);
    const again = await mongo.db.matches.findMany({
      filter: { foundId: found },
      limit: 10,
    });
    expect(again.map((m) => m.claimedAt?.getTime())).toEqual([
      first[0]?.claimedAt?.getTime(),
      first[1]?.claimedAt?.getTime(),
    ]);
  });

  test("leaves the pairs of other listings alone", async () => {
    const found = new ObjectId();
    const other = new ObjectId();
    const s = service();
    await s.create(new ObjectId(), found, scored);
    await s.create(new ObjectId(), other, scored);
    await s.settleFound(found);
    const left = await mongo.db.matches.findFirst({ foundId: other });
    expect(left?.claimedAt).toBeNull();
  });
});
