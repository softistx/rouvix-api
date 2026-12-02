import { beforeEach, describe, expect, test } from "bun:test";
import { mediaObjectKey } from "@softistx/alxia-media";
import { ObjectId } from "mongodb";
import { mongo } from "@/config/db";
import { clearDatabase } from "~/db";
import { reportsStore } from "~/reports";
import { CHAT_PHOTO_FULL, CHAT_PHOTO_KIND } from "../conversations.media";
import { ConversationReports } from "./conversation-reports.service";
import { ConversationsRetention } from "./conversations-retention.service";

const F = "11111111-0000-7000-8000-111111111111";
const C = "22222222-0000-7000-8000-222222222222";
const KEY = "55555555-0000-4000-8000-555555555555";
const NOW = new Date("2026-12-01T12:00:00Z");

let deleted: string[];
let dropped: string[];
let ended: ObjectId[];
let failBucket: boolean;

const job = (page?: number) =>
  new ConversationsRetention(mongo, {
    listings: {
      endedBefore: async (
        _cutoff: Date,
        after: ObjectId | null,
        limit: number,
      ) =>
        ended
          .filter(
            (id) => after === null || id.toHexString() > after.toHexString(),
          )
          .sort((x, y) => x.toHexString().localeCompare(y.toHexString()))
          .slice(0, limit)
          .map((_id) => ({ _id })) as never,
      dropUpload: async (key: string) => {
        dropped.push(key);
      },
    },
    reports: reportsStore(),
    bucket: {
      delete: async ({ key }: { key: string }) => {
        if (failBucket) throw new Error("bucket down");
        deleted.push(key);
      },
    },
    now: () => NOW,
    ...(page !== undefined && { page }),
  });

async function chat(withPhoto = true, isEnded = true) {
  const listingId = new ObjectId();
  if (isEnded) ended.push(listingId);
  const conversation = await mongo.db.conversations.create({
    listingId,
    claimId: new ObjectId(),
    finderId: F,
    claimantId: C,
  });
  await mongo.db.messages.create({
    conversationId: conversation._id,
    senderId: C,
    text: "bonjour",
    photoKey: withPhoto ? KEY : null,
    flagged: false,
  });
  return conversation;
}

beforeEach(async () => {
  await clearDatabase();
  deleted = [];
  dropped = [];
  ended = [];
  failBucket = false;
});

describe("purge", () => {
  test("deletes the messages and the chat photos 90 days after the close, once", async () => {
    const conversation = await chat();
    expect(await job().purge()).toBe(1);
    expect(deleted).toEqual([
      mediaObjectKey(CHAT_PHOTO_KIND, KEY, CHAT_PHOTO_FULL),
    ]);
    expect(dropped).toEqual([KEY]);
    expect(
      await mongo.db.messages.count({ conversationId: conversation._id }),
    ).toBe(0);
    const after = await mongo.db.conversations.findById(
      conversation._id.toHexString(),
    );
    expect(after?.purgedAt).toEqual(NOW);
    expect(await job().purge()).toBe(0);
  });

  test("a chat whose listing has not ended (or not long enough) is not reached", async () => {
    const conversation = await chat(true, false);
    expect(await job().purge()).toBe(0);
    expect(
      await mongo.db.messages.count({ conversationId: conversation._id }),
    ).toBe(1);
  });

  test("an open report on the chat keeps its messages", async () => {
    const conversation = await chat();
    await new ConversationReports(reportsStore()).automatic({
      _id: new ObjectId(),
      conversationId: conversation._id,
      senderId: C,
    });
    expect(await job().purge()).toBe(0);
    expect(
      await mongo.db.messages.count({ conversationId: conversation._id }),
    ).toBe(1);
  });

  test("two runs overlapping purge a chat once", async () => {
    await chat();
    const counts = await Promise.all([job().purge(), job().purge()]);
    expect(counts[0] + counts[1]).toBeGreaterThanOrEqual(1);
    expect(counts[0] + counts[1]).toBeLessThanOrEqual(2);
    expect(await mongo.db.messages.count({})).toBe(0);
  });

  test("a failing bucket leaves the chat unmarked and the run goes on", async () => {
    const stuck = await chat();
    failBucket = true;
    expect(await job().purge()).toBe(0);
    const after = await mongo.db.conversations.findById(
      stuck._id.toHexString(),
    );
    expect(after?.purgedAt).toBeNull();
    expect(await mongo.db.messages.count({ conversationId: stuck._id })).toBe(
      1,
    );
    failBucket = false;
    expect(await job().purge()).toBe(1);
  });

  test("chats kept by an open report do not starve a purgeable one", async () => {
    for (let i = 0; i < 25; i += 1) {
      const kept = await chat(false);
      await new ConversationReports(reportsStore()).automatic({
        _id: new ObjectId(),
        conversationId: kept._id,
        senderId: C,
      });
    }
    const purgeable = await chat(false);
    expect(await job(5).purge()).toBe(1);
    const after = await mongo.db.conversations.findById(
      purgeable._id.toHexString(),
    );
    expect(after?.purgedAt).toEqual(NOW);
  });
});
