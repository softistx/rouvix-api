import { beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { mongo } from "@/config/db";
import { clearDatabase } from "~/db";
import { HandoverLimits } from "./handover-limits.service";

const limits = () => new HandoverLimits(mongo, () => new Date());

beforeEach(clearDatabase);

describe("reserve", () => {
  test("numbers the comparisons one by one, per handover", async () => {
    const a = new ObjectId();
    const b = new ObjectId();
    const l = limits();
    expect(await l.reserve(a)).toBe(1);
    expect(await l.reserve(a)).toBe(2);
    expect(await l.reserve(b)).toBe(1);
  });

  test("parallel reservations are numbered without a gap or a repeat", async () => {
    const id = new ObjectId();
    const l = limits();
    const counts = await Promise.all(
      Array.from({ length: 8 }, () => l.reserve(id)),
    );
    expect([...counts].sort((x, y) => x - y)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(await mongo.db.handoverAttempts.count({ handoverId: id })).toBe(1);
  });
});
