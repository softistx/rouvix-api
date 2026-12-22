import { beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { mongo } from "@/config/db";
import { clearDatabase } from "~/db";
import { refusal } from "~/refusals";
import { AuditLog } from "./audit-log.service";

let clock: Date;
let audit: AuditLog;
const MOD = "01933333-3333-7333-8333-333333333333";
const ACC = "01944444-4444-7444-8444-444444444444";

beforeEach(async () => {
  await clearDatabase();
  clock = new Date("2026-12-01T10:00:00Z");
  audit = new AuditLog(mongo, () => clock);
});

describe("append", () => {
  test("adds one entry with the time it was made", async () => {
    await audit.append({
      actorId: MOD,
      action: "account.suspend",
      targetType: "account",
      targetId: ACC,
      detail: "fraud",
    });
    const stored = await mongo.db.auditLog.find({}).toArray();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      actorId: MOD,
      action: "account.suspend",
      targetId: ACC,
      detail: "fraud",
      createdAt: clock,
    });
  });

  test("an entry without a target or a detail stores them as null", async () => {
    await audit.append({ actorId: MOD, action: "x.y", targetType: "t" });
    const [stored] = await mongo.db.auditLog.find({}).toArray();
    expect(stored).toMatchObject({ targetId: null, detail: null });
  });
});

describe("record", () => {
  test("is append that never throws", async () => {
    expect(
      await audit.record({ actorId: MOD, action: "x.y", targetType: "t" }),
    ).toBe(true);
    const broken = new AuditLog(
      {
        db: {
          auditLog: {
            raw: { insertOne: () => Promise.reject(new Error("down")) },
          },
        },
      } as never,
      () => clock,
    );
    const quiet = console.error;
    console.error = () => undefined;
    expect(
      await broken.record({ actorId: MOD, action: "x.y", targetType: "t" }),
    ).toBe(false);
    console.error = quiet;
  });
});

describe("recordRead", () => {
  test("writes the entry, and fails closed with a 503 when it cannot", async () => {
    await audit.recordRead({
      actorId: MOD,
      action: "selfie.read",
      targetType: "claim",
    });
    expect(await mongo.db.auditLog.count({ action: "selfie.read" })).toBe(1);
    const broken = new AuditLog(
      {
        db: {
          auditLog: {
            raw: { insertOne: () => Promise.reject(new Error("down")) },
          },
        },
      } as never,
      () => clock,
    );
    const quiet = console.error;
    console.error = () => undefined;
    const error = await refusal(
      broken.recordRead({
        actorId: MOD,
        action: "selfie.read",
        targetType: "claim",
      }),
    );
    console.error = quiet;
    expect(error.extensions["code"]).toBe("auth.errors.unavailable");
  });
});

describe("list", () => {
  test("gives the newest first, paged", async () => {
    for (const action of ["a.one", "a.two", "a.three"]) {
      clock = new Date(clock.getTime() + 1000);
      await audit.append({ actorId: MOD, action, targetType: "t" });
    }
    const first = await audit.list({ first: 2, after: null }, {});
    expect(first.totalCount).toBe(3);
    expect(first.edges.map((edge) => edge.node.action)).toEqual([
      "a.three",
      "a.two",
    ]);
    const rest = await audit.list(
      { first: 2, after: first.pageInfo.endCursor },
      {},
    );
    expect(rest.edges.map((edge) => edge.node.action)).toEqual(["a.one"]);
  });
});

describe("list, narrowed", () => {
  test("counts only what the filters keep, `from` in and `to` out", async () => {
    const start = clock.getTime();
    for (const action of ["a.one", "a.two", "a.one"]) {
      clock = new Date(clock.getTime() + 1000);
      await audit.append({ actorId: MOD, action, targetType: "t" });
    }
    const page = { first: 1, after: null };
    const byAction = await audit.list(page, { action: "a.one" });
    expect(byAction.totalCount).toBe(2);
    const period = await audit.list(page, {
      from: new Date(start + 1000),
      to: new Date(start + 3000),
    });
    expect(period.totalCount).toBe(2);
  });

  test("refuses `from` after `to` as invalid input", async () => {
    const error = await refusal(
      audit.list(
        { first: 1, after: null },
        { from: new Date(2000), to: new Date(1000) },
      ),
    );
    expect(error.extensions["code"]).toBe("validation.errors.invalid-input");
  });
});

describe("the log is append-only", () => {
  test("its source has no method that updates or deletes an entry", () => {
    const source = readFileSync(
      new URL("./audit-log.service.ts", import.meta.url),
      "utf8",
    );
    expect(source).not.toMatch(
      /\.(updateOne|updateMany|deleteOne|deleteMany|findOneAndUpdate|findOneAndDelete|replaceOne|drop|bulkWrite)\(/,
    );
  });
});
