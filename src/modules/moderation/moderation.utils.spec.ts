import { describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import {
  audited,
  auditQuery,
  firstCounters,
  isObjectIdText,
} from "./moderation.utils";

describe("isObjectIdText", () => {
  test("accepts the hex of an ObjectId only", () => {
    expect(isObjectIdText(new ObjectId().toHexString())).toBe(true);
    expect(isObjectIdText("not-an-id")).toBe(false);
    expect(isObjectIdText("12")).toBe(false);
    expect(isObjectIdText("g".repeat(24))).toBe(false);
  });
});

describe("audited", () => {
  test("notes the change after it stood, with the target the result names", async () => {
    const lines: unknown[] = [];
    const audit = { record: async (entry: unknown) => void lines.push(entry) };
    const result = await audited(
      audit,
      { actorId: "a", action: "x.y", targetType: "thing" },
      (made: { id: string }) => made.id,
      async () => ({ id: "7" }),
    );
    expect(result).toEqual({ id: "7" });
    expect(lines).toEqual([
      { actorId: "a", action: "x.y", targetType: "thing", targetId: "7" },
    ]);
  });

  test("writes nothing when the change fails", async () => {
    const lines: unknown[] = [];
    const audit = { record: async (entry: unknown) => void lines.push(entry) };
    await expect(
      audited(
        audit,
        { actorId: "a", action: "x.y", targetType: "thing" },
        () => "1",
        async () => {
          throw new Error("refused");
        },
      ),
    ).rejects.toThrow("refused");
    expect(lines).toEqual([]);
  });
});

describe("firstCounters", () => {
  test("gives every field of a first score document but the incremented one", () => {
    expect(Object.keys(firstCounters({ handovers: 1 })).sort()).toEqual([
      "failedProofs",
      "reviewCount",
      "reviewStars",
      "score",
      "suspensions",
      "upheldReports",
    ]);
  });
});

describe("auditQuery", () => {
  test("keeps only the filters given, `from` in and `to` out", () => {
    const [from, to] = [new Date(1000), new Date(2000)];
    expect(auditQuery({})).toEqual({});
    expect(auditQuery({ actorId: "a", action: null, from, to })).toEqual({
      actorId: "a",
      createdAt: { $gte: from, $lt: to },
    });
  });
});
