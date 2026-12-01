import { beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import { mongo } from "@/config/db";
import { clearDatabase } from "~/db";
import { ConversationMedia } from "./conversation-media.service";

const F = "11111111-0000-7000-8000-111111111111";
const C = "22222222-0000-7000-8000-222222222222";
const KEY = "55555555-0000-7000-8000-555555555555";
const X = "33333333-0000-7000-8000-333333333333";

beforeEach(clearDatabase);

const viewer = (id: string, suspendedAt: Date | null = null) =>
  ({ id, suspendedAt }) as unknown as Viewer;
const media = (v: Viewer | null) =>
  new ConversationMedia({
    viewer: v,
    mongo,
    access: { isOrgAgent: async () => false } as never,
    now: () => new Date(),
  });

async function photoMessage() {
  const conversation = await mongo.db.conversations.create({
    listingId: new ObjectId(),
    claimId: new ObjectId(),
    finderId: F,
    claimantId: C,
  });
  await mongo.db.messages.create({
    conversationId: conversation._id,
    senderId: C,
    text: "",
    photoKey: KEY,
    flagged: false,
  });
}

describe("mayRead", () => {
  test("the two sides read, and each read is noted on the message", async () => {
    await photoMessage();
    expect(await media(viewer(F)).mayRead(KEY)).toBe(true);
    expect(await media(viewer(C)).mayRead(KEY)).toBe(true);
    const row = await mongo.db.messages.findFirst({ photoKey: KEY });
    expect(row?.photoViews.map((v) => v.accountId)).toEqual([F, C]);
  });

  test("a stranger, a visitor, a suspended side and an unknown key do not", async () => {
    await photoMessage();
    expect(await media(viewer(X)).mayRead(KEY)).toBe(false);
    expect(await media(null).mayRead(KEY)).toBe(false);
    expect(await media(viewer(F, new Date())).mayRead(KEY)).toBe(false);
    expect(
      await media(viewer(F)).mayRead("44444444-0000-7000-8000-444444444444"),
    ).toBe(false);
    const row = await mongo.db.messages.findFirst({ photoKey: KEY });
    expect(row?.photoViews).toEqual([]);
  });
});
