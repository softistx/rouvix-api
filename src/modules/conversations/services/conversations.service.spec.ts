import { beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import { mongo } from "@/config/db";
import { clearDatabase } from "~/db";
import { refusal } from "~/refusals";
import { reportsStore } from "~/reports";
import { CHAT_PHOTO_KIND } from "../conversations.media";
import { ConversationsService } from "./conversations.service";

const F = "11111111-0000-7000-8000-111111111111";
const C = "22222222-0000-7000-8000-222222222222";
const X = "33333333-0000-7000-8000-333333333333";
const as = (id: string, locale = "fr") => ({ id, locale }) as unknown as Viewer;

let low: Set<string>;
let names: Record<string, string | null>;
let notified: string[];
let uploadRows: Record<string, { accountId: string; kind: string }>;
const service = () =>
  new ConversationsService(mongo, {
    access: { isOrgAgent: async () => false } as never,
    organisations: {
      idsOf: async () => [],
      publicOf: async () => undefined,
    } as never,
    uploads: { upload: async (key) => uploadRows[key] },
    directory: {
      profile: async (id) =>
        id in names
          ? {
              displayName: names[id] ?? null,
              finderBadge: id === F,
              pictureVersion: id === F ? "7" : null,
            }
          : null,
      setFinderBadge: async () => undefined,
    },
    trust: { isLow: async (id) => low.has(id) },
    reports: reportsStore(),
    notifier: {
      notify: async (to: string) => {
        notified.push(to);
        return undefined as never;
      },
    },
    background: { run: (_n, task) => void task() },
    now: () => new Date(),
  });

beforeEach(async () => {
  await clearDatabase();
  low = new Set();
  names = { [F]: "Awa", [C]: "Jean" };
  notified = [];
  uploadRows = {};
});

const claim = () => ({
  _id: new ObjectId(),
  listingId: new ObjectId(),
  claimantId: C,
});

const code = (promise: Promise<unknown>) =>
  refusal(promise).then((e) => e.extensions["code"]);

describe("open", () => {
  test("opens one conversation per claim, whatever the races", async () => {
    const c = claim();
    const s = service();
    const [a, b] = await Promise.all([s.open(F, c, null), s.open(F, c, null)]);
    expect(a._id.equals(b._id)).toBe(true);
    expect(await mongo.db.conversations.count({})).toBe(1);
    expect(a).toMatchObject({
      finderId: F,
      claimantId: C,
      status: "OPEN",
      messageCount: 0,
    });
  });
});

describe("openedClaims", () => {
  test("lists the claims that already have a conversation", async () => {
    const s = service();
    const [a, b] = [claim(), claim()];
    await s.open(F, a, null);
    const opened = await s.openedClaims([a._id, b._id]);
    expect([...opened]).toEqual([a._id.toHexString()]);
  });
});

describe("otherSide", () => {
  test("shows a display name, a badge and a photo, never an id", async () => {
    const chat = await service().open(F, claim(), null);
    expect(await service().otherSide(as(C), chat)).toEqual({
      displayName: "Awa",
      finderBadge: true,
      pictureVersion: "7",
    });
    names[C] = null;
    expect(await service().otherSide(as(F), chat)).toEqual({
      displayName: "Utilisateur Rouvix",
      finderBadge: false,
      pictureVersion: null,
    });
    expect((await service().otherSide(as(F, "en"), chat)).displayName).toBe(
      "Rouvix user",
    );
  });
});

describe("send", () => {
  test("stores the text, counts it and tells the other side", async () => {
    const s = service();
    const chat = await s.open(F, claim(), null);
    const sent = await s.send(as(C), chat, { text: " Bonjour " });
    expect(sent).toMatchObject({
      senderId: C,
      text: "Bonjour",
      flagged: false,
    });
    expect(notified).toEqual([F]);
    const after = await mongo.db.conversations.findById(chat._id);
    expect(after?.messageCount).toBe(1);
    expect(after?.lastMessageAt).not.toBeNull();
  });

  test("refuses empty input, contacts in the first ten messages, and always for low trust", async () => {
    const s = service();
    const chat = await s.open(F, claim(), null);
    expect(await code(s.send(as(C), chat, { text: "  " }))).toBe(
      "validation.errors.invalid-input",
    );
    expect(await code(s.send(as(C), chat, { text: "moi@example.com" }))).toBe(
      "conversations.errors.blocked-content",
    );
    expect(await mongo.db.messages.count({})).toBe(0);
    low.add(C);
    const old = { ...chat, messageCount: 50 };
    expect(await code(s.send(as(C), old, { text: "moi@example.com" }))).toBe(
      "conversations.errors.blocked-content",
    );
    low.clear();
    expect((await s.send(as(C), old, { text: "moi@example.com" })).text).toBe(
      "moi@example.com",
    );
  });

  test("a photo key must be the sender's own chat upload, on no message yet", async () => {
    const s = service();
    const chat = await s.open(F, claim(), null);
    const key = "66666666-0000-7000-8000-666666666666";
    expect(await code(s.send(as(C), chat, { text: "", photoKey: key }))).toBe(
      "validation.errors.invalid-input",
    );
  });

  test("two parallel sends of one photo key leave one message and one count", async () => {
    const s = service();
    const chat = await s.open(F, claim(), null);
    const key = "66666666-0000-7000-8000-666666666666";
    uploadRows[key] = { accountId: C, kind: CHAT_PHOTO_KIND };
    const results = await Promise.allSettled([
      s.send(as(C), chat, { text: "", photoKey: key }),
      s.send(as(C), chat, { text: "", photoKey: key }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await mongo.db.messages.count({ photoKey: key })).toBe(1);
    expect(
      (await mongo.db.conversations.findById(chat._id))?.messageCount,
    ).toBe(1);
  });

  test("a message that fails to store gives its reservation back, a photo already used is invalid", async () => {
    const s = service();
    const chat = await s.open(F, claim(), null);
    const key = "77777777-0000-7000-8000-777777777777";
    uploadRows[key] = { accountId: C, kind: CHAT_PHOTO_KIND };
    await mongo.db.messages.create({
      conversationId: chat._id,
      senderId: C,
      text: "",
      photoKey: key,
      flagged: false,
    });
    // The pre-check sees the message; take it away from the pre-check only.
    const original = mongo.db.messages.findFirst;
    mongo.db.messages.findFirst = (async () => undefined) as never;
    try {
      expect(await code(s.send(as(C), chat, { text: "", photoKey: key }))).toBe(
        "validation.errors.invalid-input",
      );
    } finally {
      mongo.db.messages.findFirst = original;
    }
    expect(
      (await mongo.db.conversations.findById(chat._id))?.messageCount,
    ).toBe(0);
  });

  test("a money request is delivered, flagged and reported", async () => {
    const s = service();
    const chat = await s.open(F, claim(), null);
    const sent = await s.send(as(C), chat, { text: "envoie moi 5000 fcfa" });
    expect(sent.flagged).toBe(true);
    expect(
      await mongo.db.reports.count({
        target: "MESSAGE",
        targetId: sent._id.toHexString(),
        auto: true,
      }),
    ).toBe(1);
  });

  test("a block that lands first refuses the message and leaves the counter alone", async () => {
    const s = service();
    const chat = await s.open(F, claim(), null);
    await s.block(as(F), chat);
    expect(await code(s.send(as(C), chat, { text: "Bonjour" }))).toBe(
      "conversations.errors.blocked",
    );
    const stale = { ...chat, status: "OPEN" as const };
    expect(await code(s.send(as(C), stale, { text: "Bonjour" }))).toBe(
      "conversations.errors.blocked",
    );
    expect(
      (await mongo.db.conversations.findById(chat._id))?.messageCount,
    ).toBe(0);
    expect(await mongo.db.messages.count({})).toBe(0);
  });
});

describe("messages", () => {
  test("pages the latest first with a total", async () => {
    const s = service();
    const chat = await s.open(F, claim(), null);
    for (const text of ["un", "deux", "trois"])
      await s.send(as(C), chat, { text });
    const page = await s.messages(chat, { first: 2 });
    expect(page.totalCount).toBe(3);
    expect(page.edges.map((e) => e.node.text)).toEqual(["trois", "deux"]);
  });
});

describe("report", () => {
  test("the other side reports once; own, foreign and unknown messages are refused", async () => {
    const s = service();
    const chat = await s.open(F, claim(), null);
    const other = await s.open(F, claim(), null);
    const sent = await s.send(as(C), chat, { text: "Bonjour" });
    const foreign = await s.send(as(C), other, { text: "Salut" });
    await s.report(as(F), chat, sent._id.toHexString());
    await s.report(as(F), chat, sent._id.toHexString());
    expect(
      await mongo.db.reports.count({ target: "MESSAGE", auto: false }),
    ).toBe(1);
    for (const id of [
      sent._id.toHexString(),
      foreign._id.toHexString(),
      "nope",
    ]) {
      const viewer = id === sent._id.toHexString() ? as(C) : as(F);
      expect(await code(s.report(viewer, chat, id))).toBe(
        "validation.errors.invalid-input",
      );
    }
  });
});

describe("block", () => {
  test("either side blocks, a stranger cannot, and blocking twice answers as is", async () => {
    const s = service();
    const chat = await s.open(F, claim(), null);
    expect(await code(s.block(as(X), chat))).toBe(
      "conversations.errors.not-participant",
    );
    const blocked = await s.block(as(C), chat);
    expect(blocked).toMatchObject({ status: "BLOCKED", blockedBy: C });
    const again = await s.block(as(F), chat);
    expect(again).toMatchObject({ status: "BLOCKED", blockedBy: C });
  });
});

describe("mine", () => {
  test("lists the viewer's conversations only", async () => {
    const s = service();
    await s.open(F, claim(), null);
    expect(await s.mine(as(C))).toHaveLength(1);
    expect(await s.mine(as(X))).toHaveLength(0);
  });
});
