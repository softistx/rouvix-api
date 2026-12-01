import { describe, expect, spyOn, test } from "bun:test";
import { ObjectId } from "mongodb";
import {
  audited,
  firstCounters,
  isObjectIdText,
  quietly,
} from "./moderation.utils";

describe("isObjectIdText", () => {
  test("accepts the hex of an ObjectId only", () => {
    expect(isObjectIdText(new ObjectId().toHexString())).toBe(true);
    expect(isObjectIdText("not-an-id")).toBe(false);
    expect(isObjectIdText("12")).toBe(false);
    expect(isObjectIdText("g".repeat(24))).toBe(false);
  });
});

describe("quietly", () => {
  test("runs the effect and says so; a failure is logged, never thrown", async () => {
    expect(await quietly("ok", async () => 1)).toBe(true);
    const log = spyOn(console, "error").mockImplementation(() => undefined);
    expect(
      await quietly("boom", async () => {
        throw new Error("down");
      }),
    ).toBe(false);
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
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
