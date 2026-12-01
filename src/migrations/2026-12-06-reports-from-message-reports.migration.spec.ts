import { beforeEach, describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { ObjectId } from "mongodb";
import { freshMigrationDb, type RawDoc } from "~/migrations";
import {
  id,
  reportsFromMessageReports,
} from "./2026-12-06-reports-from-message-reports.migration";

const list = [reportsFromMessageReports];
const MESSAGE = new ObjectId();
const CHAT = new ObjectId();
const AUTO = new ObjectId();
const BY_HAND = new ObjectId();
let db: Db;

beforeEach(async () => {
  db = await freshMigrationDb();
  const at = new Date("2026-12-01T10:00:00Z");
  await db.collection<RawDoc>("messageReports").insertMany([
    {
      _id: AUTO,
      conversationId: CHAT,
      messageId: MESSAGE,
      reason: "money-request",
      source: "auto",
      reporterId: null,
      reportedId: "sender",
      createdAt: at,
      updatedAt: at,
    },
    {
      _id: BY_HAND,
      conversationId: CHAT,
      messageId: MESSAGE,
      reason: "user",
      source: "user",
      reporterId: "reader",
      reportedId: "sender",
      createdAt: at,
      updatedAt: at,
    },
  ] as never);
});

const copy = (key: ObjectId) =>
  db.collection<RawDoc>("reports").findOne({ _id: key as never });

describe(id, () => {
  test("up copies each message report as an open report on the message", async () => {
    await migrate(db, list);
    expect(await copy(AUTO)).toMatchObject({
      target: "MESSAGE",
      targetId: MESSAGE.toHexString(),
      auto: true,
      reporterId: null,
      status: "OPEN",
    });
    expect(await copy(BY_HAND)).toMatchObject({
      auto: false,
      reporterId: "reader",
      reportedId: "sender",
    });
    expect(await db.collection("messageReports").countDocuments()).toBe(2);
  });

  test("a report a moderator handled since is not touched by a second run", async () => {
    await migrate(db, list);
    await db
      .collection("reports")
      .updateOne({ _id: AUTO as never }, { $set: { status: "DISMISSED" } });
    await db.collection("_migrations").deleteMany({});
    await migrate(db, list);
    expect(await copy(AUTO)).toMatchObject({ status: "DISMISSED" });
    expect(await db.collection("reports").countDocuments()).toBe(2);
  });

  test("down deletes the copies and keeps the message reports", async () => {
    await migrate(db, list);
    await db
      .collection<RawDoc>("reports")
      .insertOne({ _id: new ObjectId() as never, target: "LISTING" });
    await rollback(db, list, {});
    expect(await copy(AUTO)).toBeNull();
    expect(await db.collection("reports").countDocuments()).toBe(1);
    expect(await db.collection("messageReports").countDocuments()).toBe(2);
  });
});
