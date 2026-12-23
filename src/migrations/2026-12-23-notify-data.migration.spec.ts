import { beforeEach, describe, expect, test } from "bun:test";
import { migrate } from "@softistx/mongo/migrations";
import { type Db, ObjectId } from "mongodb";
import { clavixIssuer } from "@/shared/clavix-issuer";
import { freshMigrationDb, type RawDoc } from "~/migrations";
import { id, notifyData } from "./2026-12-23-notify-data.migration";

const list = [notifyData];
const at = new Date("2026-12-01T10:00:00Z");
const listingId = new ObjectId();
const noticeId = new ObjectId();
const iss = clavixIssuer();
let db: Db;

beforeEach(async () => {
  db = await freshMigrationDb([
    "notifications",
    "accountSettings",
    "notifyNotices",
    "notifyPreferences",
  ]);
  await db.collection("notifications").insertOne({
    _id: noticeId,
    accountId: "ama",
    kind: "MATCH",
    listingId,
    readAt: at,
    createdAt: at,
  });
  await db.collection<RawDoc>("accountSettings").insertOne({
    _id: "ama",
    notifyMatch: false,
    notifyMessage: true,
    notifyClaim: true,
    emailCopies: true,
    pushPreviews: true,
  });
});

const one = (name: string) => db.collection<RawDoc>(name).find({}).toArray();

describe(id, () => {
  test("copies each notice with its dates, read state and listing", async () => {
    await migrate(db, list);
    const hex = listingId.toHexString();
    expect(await one("notifyNotices")).toEqual([
      {
        _id: noticeId.toHexString(),
        iss,
        sub: "ama",
        type: "MATCH",
        ref: hex,
        data: { listingId: hex },
        inApp: true,
        readAt: at,
        createdAt: at,
        seq: expect.any(ObjectId),
      },
    ]);
  });

  test("turns the settings into preferences", async () => {
    await migrate(db, list);
    expect(await one("notifyPreferences")).toEqual([
      {
        _id: JSON.stringify([iss, "ama"]),
        iss,
        sub: "ama",
        showPreviews: true,
        overrides: {
          "t:MATCH": { push: false, mail: false },
          "t:MESSAGE": { mail: true },
          "t:CLAIM": { mail: true },
          "t:ALERT": { mail: true },
          "t:MODERATION": { mail: true },
          "t:EXPIRY": { mail: true },
          "t:ID_UNCLAIMED": { mail: true },
        },
      },
    ]);
  });

  test("a second run changes nothing, and the old rows stay", async () => {
    await migrate(db, list);
    const first = await one("notifyNotices");
    await notifyData.up({ db, session: undefined } as never);
    expect(await one("notifyNotices")).toEqual(first);
    expect(await db.collection("notifications").countDocuments()).toBe(1);
    expect(await db.collection("accountSettings").countDocuments()).toBe(1);
  });
});
