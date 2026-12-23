import { defineMigration } from "@softistx/mongo/migrations";
import { type Document, ObjectId } from "mongodb";
import { clavixIssuer } from "@/shared/clavix-issuer";
import { inSession, type KitContext } from "./kit";

export const id = "2026-12-23-notify-data";

type OldNotice = {
  _id: ObjectId;
  accountId: string;
  kind: string;
  listingId?: ObjectId | null;
  readAt?: Date | null;
  createdAt: Date;
};
type OldSettings = {
  _id: string;
  notifyMatch?: boolean;
  notifyMessage?: boolean;
  notifyClaim?: boolean;
  notifyAlert?: boolean;
  emailCopies?: boolean;
  pushPreviews?: boolean;
};

// The kinds the old settings could turn off, and those they could not.
const SWITCHES = {
  MATCH: "notifyMatch",
  MESSAGE: "notifyMessage",
  CLAIM: "notifyClaim",
  ALERT: "notifyAlert",
} as const;
const ALWAYS_ON = ["MODERATION", "EXPIRY", "ID_UNCLAIMED"];

// A kind turned off stays quiet by push and by mail; the e-mail copies turn
// mail on for every other kind. What is left unsaid keeps the default.
const overridesOf = (settings: OldSettings) => {
  const overrides: Record<string, { push?: boolean; mail?: boolean }> = {};
  for (const [kind, field] of Object.entries(SWITCHES)) {
    if (settings[field] === false) {
      overrides[`t:${kind}`] = { push: false, mail: false };
    } else if (settings.emailCopies) {
      overrides[`t:${kind}`] = { mail: true };
    }
  }
  if (settings.emailCopies) {
    for (const kind of ALWAYS_ON) overrides[`t:${kind}`] = { mail: true };
  }
  return overrides;
};

// One upsert that only inserts: a row already there is left as it is.
const insertOnly = (_id: string, document: Document) => ({
  updateOne: {
    filter: { _id } as never,
    update: { $setOnInsert: document },
    upsert: true,
  },
});

// Each notice keeps its id, dates and read state. It is marked as recorded:
// nothing is queued, so no push or mail leaves for it.
async function copyNotices(ctx: KitContext) {
  const old = await ctx.db
    .collection<OldNotice>("notifications")
    .find({}, inSession(ctx))
    .sort({ createdAt: 1, _id: 1 })
    .toArray();
  if (old.length === 0) return;
  const iss = clavixIssuer();
  await ctx.db.collection("notifyNotices").bulkWrite(
    old.map((notice) => {
      const listingId = notice.listingId?.toHexString() ?? null;
      return insertOnly(notice._id.toHexString(), {
        iss,
        sub: notice.accountId,
        type: notice.kind,
        ref: listingId,
        data: listingId === null ? {} : { listingId },
        inApp: true,
        readAt: notice.readAt ?? null,
        createdAt: notice.createdAt,
        seq: new ObjectId(),
      });
    }),
    inSession(ctx),
  );
}

async function copyPreferences(ctx: KitContext) {
  const old = await ctx.db
    .collection<OldSettings>("accountSettings")
    .find({}, inSession(ctx))
    .toArray();
  if (old.length === 0) return;
  const iss = clavixIssuer();
  await ctx.db.collection("notifyPreferences").bulkWrite(
    old.map((settings) =>
      insertOnly(JSON.stringify([iss, settings._id]), {
        iss,
        sub: settings._id,
        overrides: overridesOf(settings),
        showPreviews: settings.pushPreviews === true,
      }),
    ),
    inSession(ctx),
  );
}

// The notices and the settings move to @softistx/notify's collections. The old
// ones are read and left as they were: the data only grows, so `down` has
// nothing to undo. Push subscriptions are not copied: a browser subscribes
// again, under the new key.
export const notifyData = defineMigration({
  id,
  async up({ db, session }) {
    const ctx = { db, session, migration: id };
    await copyNotices(ctx);
    await copyPreferences(ctx);
  },
  async down() {},
});
