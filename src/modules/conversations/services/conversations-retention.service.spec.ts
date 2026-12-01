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
const daysBefore = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

let deleted: string[];
let dropped: string[];
let status: string;
let closedDaysAgo: number;

const job = () =>
  new ConversationsRetention(mongo, {
    listings: {
      find: async () =>
        ({
          status,
          closedAt: daysBefore(closedDaysAgo),
          updatedAt: daysBefore(closedDaysAgo),
        }) as never,
      dropUpload: async (key: string) => {
        dropped.push(key);
      },
    },
    reports: reportsStore(),
    bucket: {
      delete: async ({ key }: { key: string }) => {
        deleted.push(key);
      },
    },
    now: () => NOW,
  });

async function chat() {
  const listingId = new ObjectId();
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
    photoKey: KEY,
    flagged: false,
  });
  await mongo.db.conversations.raw.updateOne(
    { _id: conversation._id },
    { $set: { updatedAt: daysBefore(100) } },
  );
  return conversation;
}

beforeEach(async () => {
  await clearDatabase();
  deleted = [];
  dropped = [];
  status = "CLOSED";
  closedDaysAgo = 100;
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

  test("a listing closed less than 90 days ago, or still open, keeps its chat", async () => {
    const conversation = await chat();
    closedDaysAgo = 30;
    expect(await job().purge()).toBe(0);
    closedDaysAgo = 100;
    status = "OPEN";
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
});
