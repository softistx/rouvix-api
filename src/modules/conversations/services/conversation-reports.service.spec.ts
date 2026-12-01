import { beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { mongo } from "@/config/db";
import { clearDatabase } from "~/db";
import { reportsStore } from "~/reports";
import { ConversationReports } from "./conversation-reports.service";

const A = "11111111-0000-7000-8000-111111111111";
const B = "22222222-0000-7000-8000-222222222222";
const S = "33333333-0000-7000-8000-333333333333";
const reports = () => new ConversationReports(reportsStore());
const message = () => ({
  _id: new ObjectId(),
  conversationId: new ObjectId(),
  senderId: S,
});

beforeEach(clearDatabase);

describe("automatic", () => {
  test("opens a money-request report with no reporter, once per message", async () => {
    const m = message();
    expect(await reports().automatic(m)).toBe(true);
    expect(await reports().automatic(m)).toBe(false);
    const rows = await mongo.db.reports.findMany({ filter: {} });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      target: "MESSAGE",
      targetId: m._id.toHexString(),
      reason: "money-request",
      auto: true,
      reporterId: null,
      reportedId: S,
    });
  });
});

describe("byUser", () => {
  test("one report per reporter and message, whatever the races", async () => {
    const m = message();
    const results = await Promise.all([
      reports().byUser(m, A),
      reports().byUser(m, A),
      reports().byUser(m, B),
    ]);
    expect(results.filter(Boolean)).toHaveLength(2);
    expect(
      await mongo.db.reports.count({ targetId: m._id.toHexString() }),
    ).toBe(2);
  });

  test("an automatic and a user report of one message are two rows", async () => {
    const m = message();
    await reports().automatic(m);
    await reports().byUser(m, A);
    expect(
      await mongo.db.reports.count({ targetId: m._id.toHexString() }),
    ).toBe(2);
  });
});
