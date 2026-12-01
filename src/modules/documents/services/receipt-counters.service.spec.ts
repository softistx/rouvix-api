import { beforeEach, describe, expect, test } from "bun:test";
import { mongo } from "@/config/db";
import { clearDatabase } from "~/db";
import { ReceiptCounters } from "./receipt-counters.service";

const counters = () => new ReceiptCounters(mongo, () => new Date());

beforeEach(clearDatabase);

describe("next", () => {
  test("numbers one by one, per country and per year", async () => {
    const c = counters();
    expect(await c.next("CM", 2026)).toBe(1);
    expect(await c.next("CM", 2026)).toBe(2);
    expect(await c.next("CM", 2027)).toBe(1);
    expect(await c.next("SN", 2026)).toBe(1);
  });

  test("parallel calls on a new series each get their own number", async () => {
    const c = counters();
    const numbers = await Promise.all(
      Array.from({ length: 25 }, () => c.next("CM", 2026)),
    );
    expect([...numbers].sort((a, b) => a - b)).toEqual(
      Array.from({ length: 25 }, (_, i) => i + 1),
    );
    expect(await mongo.db.receiptCounters.count({ countryCode: "CM" })).toBe(1);
  });

  test("parallel calls from several instances share the one series", async () => {
    const numbers = await Promise.all(
      Array.from({ length: 12 }, () => counters().next("CM", 2026)),
    );
    expect(new Set(numbers).size).toBe(12);
    expect(Math.max(...numbers)).toBe(12);
  });
});
