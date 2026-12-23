import { beforeEach, describe, expect, test } from "bun:test";
import type { MediaUploaded } from "@softistx/alxia-media";
import { ObjectId } from "mongodb";
import { janusAccess, PLATFORM, viewerOf } from "@/auth/access";
import { mongo } from "@/config/db";
import { AuditLog, ReportEvidenceService } from "@/modules/moderation";
import { OrganisationRelations } from "@/modules/organisations/organisations.janus";
import { RegisterAttachments } from "@/modules/register";
import { type AuthApp, authApp } from "~/auth";
import { cameroon } from "~/countries";
import { clearDatabase, resetConfig } from "~/db";
import { fakeE164, signedIn } from "~/fixtures";
import { listingsAs, lostContent, photoOf } from "~/listings";
import { refusal } from "~/refusals";
import { ListingMedia, UPLOADS_PER_HOUR } from "./listing-media.service";

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});

const brokenAudit = () =>
  new AuditLog(
    {
      db: {
        auditLog: {
          raw: { insertOne: () => Promise.reject(new Error("down")) },
        },
      },
    } as never,
    () => new Date(),
  );

const rulesFor = (
  viewer: ReturnType<typeof viewerOf> | null,
  audit?: AuditLog,
) =>
  new ListingMedia({
    viewer,
    access: janusAccess(kit.auth),
    mongo,
    now: () => new Date(kit.clock.now()),
    audit: audit ?? new AuditLog(mongo, () => new Date(kit.clock.now())),
    evidence: new ReportEvidenceService(mongo, janusAccess(kit.auth)),
    carriers: new RegisterAttachments(mongo),
  });
const as = async (n: number) => {
  const person = await signedIn(kit, { phone: fakeE164(n) });
  return { ...person, viewer: viewerOf(person.account, cameroon) };
};
const uploaded = (key: string): MediaUploaded => ({
  key,
  kind: "listing-photos",
  contentType: "image/jpeg",
  size: 10,
  sizes: ["full"],
  renditions: [],
});

describe("mayWrite", () => {
  test("an anonymous request is a 401, a suspended account refused, an account allowed", async () => {
    expect(await rulesFor(null).mayWrite()).toEqual({
      code: "unauthenticated",
      status: 401,
    });
    const me = await as(1);
    expect(await rulesFor(me.viewer).mayWrite()).toBe(true);
    expect(
      await rulesFor({ ...me.viewer, suspendedAt: new Date() }).mayWrite(),
    ).toBe(false);
  });

  test("the thirty-first upload of the hour is a 429, an hour later it is allowed again", async () => {
    const me = await as(1);
    for (let n = 0; n < UPLOADS_PER_HOUR; n += 1) {
      await mongo.db.listingUploads.create({
        _id: crypto.randomUUID(),
        accountId: me.account.id,
        kind: "listing-photos",
        contentType: "image/jpeg",
        size: 1,
      });
    }
    expect(await rulesFor(me.viewer).mayWrite()).toEqual({
      code: "too_many_uploads",
      status: 429,
    });
    kit.clock.advance(2 * 3_600_000);
    expect(await rulesFor(me.viewer).mayWrite()).toBe(true);
  });
});

describe("recordUpload", () => {
  test("keeps who uploaded the key, and nothing for an anonymous request", async () => {
    const me = await as(1);
    const key = crypto.randomUUID();
    await rulesFor(me.viewer).recordUpload(uploaded(key));
    expect(await mongo.db.listingUploads.findById(key)).toMatchObject({
      accountId: me.account.id,
      size: 10,
    });
    const other = crypto.randomUUID();
    await rulesFor(null).recordUpload(uploaded(other));
    expect(await mongo.db.listingUploads.findById(other)).toBeUndefined();
  });
});

describe("mayRead", () => {
  test("a key nobody knows is refused, an unattached one is its uploader's", async () => {
    const [me, other] = [await as(1), await as(2)];
    expect(await rulesFor(me.viewer).mayRead(crypto.randomUUID())).toBe(false);
    const key = crypto.randomUUID();
    await rulesFor(me.viewer).recordUpload(uploaded(key));
    expect(await rulesFor(me.viewer).mayRead(key)).toBe(true);
    expect(await rulesFor(other.viewer).mayRead(key)).toBe(false);
    expect(await rulesFor(null).mayRead(key)).toBe(false);
  });

  test("a suspended account reads nothing, not even its own photo", async () => {
    const me = await listingsAs(kit);
    const key = await photoOf(kit, me.token);
    expect(
      await rulesFor({ ...me.viewer, suspendedAt: new Date() }).mayRead(key),
    ).toBe(false);
  });

  test("a public ready photo is anybody's, an ID document's is its editors' alone", async () => {
    const me = await listingsAs(kit);
    const stranger = await as(2);
    const [photo, scan] = [
      await photoOf(kit, me.token),
      await photoOf(kit, me.token),
    ];
    await me.listings.declare(
      me.viewer,
      { ...lostContent({ photoKeys: [photo] }), kind: "LOST", publish: true },
      null,
    );
    await kit.auth.background.settled();
    await me.listings.declare(
      me.viewer,
      {
        ...lostContent({
          categoryKey: "DOCUMENT",
          documentType: "CNI",
          photoKeys: [scan],
        }),
        kind: "LOST",
        publish: true,
      },
      null,
    );
    await kit.auth.background.settled();
    expect(await rulesFor(null).mayRead(photo)).toBe(true);
    expect(await rulesFor(stranger.viewer).mayRead(photo)).toBe(true);
    expect(await rulesFor(null).mayRead(scan)).toBe(false);
    expect(await rulesFor(stranger.viewer).mayRead(scan)).toBe(false);
    expect(await rulesFor(me.viewer).mayRead(scan)).toBe(true);
    // The editor's read of an ID photo fails closed without its audit line.
    const quiet = console.error;
    console.error = () => undefined;
    const error = await refusal(
      rulesFor(me.viewer, brokenAudit()).mayRead(scan),
    );
    console.error = quiet;
    expect(error.extensions["code"]).toBe("auth.errors.unavailable");
  });
});

describe("a key of a register entry no listing carries", () => {
  // An entry holding `me`'s upload, and an agent of its organisation.
  const entryOf = async (categoryKey: string) => {
    const [me, colleague] = [await as(1), await as(2)];
    const organisationId = new ObjectId();
    await new OrganisationRelations(kit.auth).hold(
      organisationId,
      colleague.account.id,
      "AGENT",
    );
    const key = crypto.randomUUID();
    await rulesFor(me.viewer).recordUpload(uploaded(key));
    const entry = await mongo.as(me.account.id).db.registerEntries.create({
      organisationId,
      number: 1,
      categoryKey,
      title: "Un trousseau",
      status: "STORED",
      photoKeys: [key],
      foundAt: new Date(kit.clock.now()),
      receivedAt: new Date(kit.clock.now()),
    });
    return { colleague, key, entry };
  };

  test("its organisation's agent reads it, not a stranger or a visitor", async () => {
    const { colleague, key } = await entryOf("KEYS");
    const stranger = await as(3);
    expect(await rulesFor(colleague.viewer).mayRead(key)).toBe(true);
    expect(await rulesFor(stranger.viewer).mayRead(key)).toBe(false);
    expect(await rulesFor(null).mayRead(key)).toBe(false);
    expect(await mongo.db.auditLog.count({})).toBe(0);
  });

  test("a colleague's read of a document category's photo is audited", async () => {
    const { colleague, key, entry } = await entryOf("DOCUMENT");
    expect(await rulesFor(colleague.viewer).mayRead(key)).toBe(true);
    expect(await mongo.db.auditLog.find({}).toArray()).toMatchObject([
      {
        actorId: colleague.account.id,
        action: "id-photo.read",
        targetType: "register-entry",
        targetId: entry._id.toHexString(),
      },
    ]);
  });
});

describe("a moderator's read through a report", () => {
  // A removed object listing and a removed ID document listing, one photo each.
  const removed = async () => {
    const me = await listingsAs(kit);
    const keys = [await photoOf(kit, me.token), await photoOf(kit, me.token)];
    const [photo, scan] = keys as [string, string];
    for (const content of [
      lostContent({ photoKeys: [photo] }),
      lostContent({
        categoryKey: "DOCUMENT",
        documentType: "CNI",
        photoKeys: [scan],
      }),
    ]) {
      await me.listings.declare(
        me.viewer,
        { ...content, kind: "LOST", publish: true },
        null,
      );
      await kit.auth.background.settled();
    }
    await mongo.db.listings.raw.updateMany({}, { $set: { status: "REMOVED" } });
    const listingOf = async (key: string) => {
      const found = await mongo.db.listings.findFirst({ "photos.key": key });
      if (found === undefined) throw new Error("no listing");
      return found;
    };
    const blurred = (await listingOf(scan)).photos[0]?.blurredKey;
    if (!blurred) throw new Error("no blurred copy");
    return { me, photo, scan, blurred, listingOf };
  };
  const report = async (
    listingId: string,
    reportedId: string | null = null,
  ) => {
    await mongo.db.reports.create({
      target: "LISTING",
      targetId: listingId,
      reason: "spam",
      reporterId: null,
      reportedId,
    });
  };
  const moderator = async (n: number) => {
    const person = await as(n);
    await kit.auth.permissions.grant(PLATFORM, "moderators", {
      type: "user",
      id: person.account.id,
    });
    return person;
  };
  const reads = () =>
    mongo.db.auditLog.findMany({ filter: { action: "listing-photo.read" } });

  test("opens a removed listing's photo, one audit line per read", async () => {
    const { photo, listingOf } = await removed();
    const mod = await moderator(3);
    const id = (await listingOf(photo))._id.toHexString();
    await report(id);
    expect(await rulesFor(mod.viewer).mayRead(photo)).toBe(true);
    expect(await reads()).toMatchObject([
      { actorId: mod.account.id, targetType: "listing", targetId: id },
    ]);
  });

  test("an ID document's photo stays its blurred copy, that read audited", async () => {
    const { scan, blurred, listingOf } = await removed();
    const mod = await moderator(3);
    await report((await listingOf(scan))._id.toHexString());
    expect(await rulesFor(mod.viewer).mayRead(scan)).toBe(false);
    expect(await reads()).toEqual([]);
    expect(await rulesFor(mod.viewer).mayReadBlurred(blurred)).toBe(true);
    expect(await reads()).toHaveLength(1);
  });

  test("nothing without a report on that listing, or with one about themselves", async () => {
    const { photo, scan, blurred, listingOf } = await removed();
    const mod = await moderator(3);
    expect(await rulesFor(mod.viewer).mayRead(photo)).toBe(false);
    await report((await listingOf(scan))._id.toHexString(), mod.account.id);
    expect(await rulesFor(mod.viewer).mayRead(photo)).toBe(false);
    expect(await rulesFor(mod.viewer).mayReadBlurred(blurred)).toBe(false);
    expect(await reads()).toEqual([]);
  });

  test("a report opens nothing to a visitor or an ordinary account", async () => {
    const { photo, scan, blurred, listingOf } = await removed();
    const stranger = await as(3);
    for (const key of [photo, scan]) {
      await report((await listingOf(key))._id.toHexString());
    }
    for (const viewer of [null, stranger.viewer]) {
      expect(await rulesFor(viewer).mayRead(photo)).toBe(false);
      expect(await rulesFor(viewer).mayReadBlurred(blurred)).toBe(false);
    }
    expect(await reads()).toEqual([]);
  });

  test("fails closed when the audit line cannot be written", async () => {
    const { photo, scan, blurred, listingOf } = await removed();
    const mod = await moderator(3);
    for (const key of [photo, scan]) {
      await report((await listingOf(key))._id.toHexString());
    }
    const quiet = console.error;
    console.error = () => undefined;
    const rules = rulesFor(mod.viewer, brokenAudit());
    const errors = [
      await refusal(rules.mayRead(photo)),
      await refusal(rules.mayReadBlurred(blurred)),
    ];
    console.error = quiet;
    for (const error of errors) {
      expect(error.extensions["code"]).toBe("auth.errors.unavailable");
    }
  });

  test("a public listing's photo needs no audit line", async () => {
    const { photo, listingOf } = await removed();
    const mod = await moderator(3);
    await report((await listingOf(photo))._id.toHexString());
    await mongo.db.listings.raw.updateMany({}, { $set: { status: "OPEN" } });
    expect(await rulesFor(mod.viewer, brokenAudit()).mayRead(photo)).toBe(true);
    expect(await reads()).toEqual([]);
  });
});
