import { beforeEach, describe, expect, test } from "bun:test";
import { mongo } from "@/config/db";
import { clearDatabase } from "~/db";
import { refusal } from "~/refusals";
import { SuspensionsService } from "./suspensions.service";

const ACC = "01933333-3333-7333-8333-333333333333";
const MOD = "01944444-4444-7444-8444-444444444444";
const OTHER = "01955555-5555-7555-8555-555555555555";

let suspensions: SuspensionsService;

beforeEach(async () => {
  await clearDatabase();
  suspensions = new SuspensionsService(mongo, () => new Date());
});

describe("suspend and restore", () => {
  test("suspends once, lifts once, and suspends again with the count moved", async () => {
    await suspensions.suspend(ACC, MOD, "fraud");
    expect(await suspensions.isSuspended(ACC)).toBe(true);
    await suspensions.restore(ACC, MOD);
    expect(await suspensions.isSuspended(ACC)).toBe(false);
    await suspensions.suspend(ACC, MOD, "again");
    const stored = await mongo.db.suspensions.findOne({ accountId: ACC });
    expect(stored).toMatchObject({
      status: "ACTIVE",
      count: 2,
      reason: "again",
    });
  });

  test("a second suspension or a restore of a free account is refused", async () => {
    await suspensions.suspend(ACC, MOD, "fraud");
    const twice = await refusal(suspensions.suspend(ACC, OTHER, "x"));
    expect(twice.extensions["code"]).toBe(
      "moderation.errors.already-suspended",
    );
    const free = await refusal(suspensions.restore(OTHER, MOD));
    expect(free.extensions["code"]).toBe("moderation.errors.not-suspended");
  });

  test("two suspensions at once give one winner", async () => {
    const results = await Promise.allSettled([
      suspensions.suspend(ACC, MOD, "a"),
      suspensions.suspend(ACC, OTHER, "b"),
    ]);
    expect(results.filter((one) => one.status === "fulfilled")).toHaveLength(1);
    expect(await mongo.db.suspensions.count({ accountId: ACC })).toBe(1);
  });

  test("two restores at once give one winner", async () => {
    await suspensions.suspend(ACC, MOD, "a");
    const results = await Promise.allSettled([
      suspensions.restore(ACC, MOD),
      suspensions.restore(ACC, OTHER),
    ]);
    expect(results.filter((one) => one.status === "fulfilled")).toHaveLength(1);
  });
});

describe("revert", () => {
  test("undoes a suspension and a lifting", async () => {
    await suspensions.suspend(ACC, MOD, "a");
    await suspensions.revert(ACC, MOD, false);
    expect(await suspensions.isSuspended(ACC)).toBe(false);
    await suspensions.suspend(ACC, MOD, "b");
    await suspensions.restore(ACC, OTHER);
    await suspensions.revert(ACC, OTHER, true);
    expect(await suspensions.isSuspended(ACC)).toBe(true);
  });
});
