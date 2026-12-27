import { beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import { mongo } from "@/config/db";
import { AuditLog } from "@/modules/moderation";
import { clearDatabase } from "~/db";
import { refusal } from "~/refusals";
import { DOCUMENT_KIND, LOGO_KIND } from "../organisations.media";
import { OrganisationMedia } from "./organisation-media.service";

// Who reads a verification document: its uploader until it is attached, then
// the administrators of the organisation that carries it and the moderators.

const KEY = crypto.randomUUID();
const viewer = (id: string, suspendedAt: Date | null = null) =>
  ({ id, suspendedAt }) as Viewer;
const uploader = viewer(crypto.randomUUID());
const own = new ObjectId();
const other = new ObjectId();
const MOD = crypto.randomUUID();
const OWN_ADMIN = crypto.randomUUID();
const OTHER_ADMIN = crypto.randomUUID();
const AGENT = crypto.randomUUID();

// Admins of `own` only; `mod` is the moderator.
const access = {
  isOrgAdmin: async (v: Viewer, id: ObjectId) =>
    v.id === OWN_ADMIN
      ? id.equals(own)
      : v.id === OTHER_ADMIN && id.equals(other),
  isModerator: async (v: Viewer) => v.id === MOD,
  isOrgAgent: async (v: Viewer, id: ObjectId) =>
    (v.id === OWN_ADMIN || v.id === AGENT) && id.equals(own),
};
const ENTRY = new ObjectId();
let deposited = false;
const deposits = {
  carrierOfDocument: async (key: string) =>
    deposited && key === KEY ? { _id: ENTRY, organisationId: own } : undefined,
};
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

const media = (v: Viewer | null, audit?: AuditLog) =>
  new OrganisationMedia({
    viewer: v,
    access,
    mongo,
    audit: audit ?? new AuditLog(mongo, () => new Date()),
    deposits,
  });

beforeEach(async () => {
  deposited = false;
  await clearDatabase();
  await mongo.db.listingUploads.create({
    _id: KEY,
    accountId: uploader.id,
    kind: DOCUMENT_KIND,
    contentType: "image/jpeg",
    size: 10,
  });
});

const attach = () =>
  mongo.db.organisations.create({
    _id: own,
    name: "Mairie",
    slug: "mairie",
    kind: "TOWN_HALL",
    city: "Douala",
    countryCode: "CM",
    verificationDocuments: [{ key: KEY }],
  });

describe("mayRead", () => {
  test("a visitor reads nothing", async () => {
    expect(await media(null).mayRead(KEY)).toBe(false);
    await attach();
    expect(await media(null).mayRead(KEY)).toBe(false);
  });

  test("a suspended account reads nothing, its own upload included", async () => {
    expect(await media(viewer(uploader.id, new Date())).mayRead(KEY)).toBe(
      false,
    );
  });

  test("the uploader reads it before it is attached, and not another account", async () => {
    expect(await media(uploader).mayRead(KEY)).toBe(true);
    expect(await media(viewer("stranger")).mayRead(KEY)).toBe(false);
  });

  test("once attached, the uploader no longer reads it; the organisation's admin and a moderator do", async () => {
    await attach();
    expect(await media(uploader).mayRead(KEY)).toBe(false);
    expect(await media(viewer(OWN_ADMIN)).mayRead(KEY)).toBe(true);
    expect(await media(viewer(MOD)).mayRead(KEY)).toBe(true);
  });

  test("an allowed read of an attached document is audited, a refusal is not", async () => {
    await attach();
    await media(viewer(OTHER_ADMIN)).mayRead(KEY);
    expect(await mongo.db.auditLog.count({})).toBe(0);
    await media(viewer(MOD)).mayRead(KEY);
    const [entry] = await mongo.db.auditLog.find({}).toArray();
    expect(entry).toMatchObject({
      actorId: MOD,
      action: "document.read",
      targetType: "organisation",
      targetId: own.toHexString(),
    });
  });

  test("a document read fails closed when the audit line cannot be written", async () => {
    await attach();
    const quiet = console.error;
    console.error = () => undefined;
    const error = await refusal(media(viewer(MOD), brokenAudit()).mayRead(KEY));
    console.error = quiet;
    expect(error.extensions["code"]).toBe("auth.errors.unavailable");
  });

  test("another organisation's admin reads nothing", async () => {
    await attach();
    expect(await media(viewer(OTHER_ADMIN)).mayRead(KEY)).toBe(false);
  });

  test("a deposit's document is its agents' alone, audited on the entry", async () => {
    deposited = true;
    for (const id of [uploader.id, OTHER_ADMIN, MOD]) {
      expect(await media(viewer(id)).mayRead(KEY)).toBe(false);
    }
    expect(await media(null).mayRead(KEY)).toBe(false);
    expect(await media(viewer(AGENT, new Date())).mayRead(KEY)).toBe(false);
    expect(await mongo.db.auditLog.count({})).toBe(0);
    expect(await media(viewer(AGENT)).mayRead(KEY)).toBe(true);
    expect(await mongo.db.auditLog.find({}).toArray()).toMatchObject([
      {
        actorId: AGENT,
        action: "document.read",
        targetType: "register-entry",
        targetId: ENTRY.toHexString(),
      },
    ]);
  });

  test("a document of another kind is not read as an upload", async () => {
    await mongo.db.listingUploads.raw.updateOne(
      { _id: KEY as never },
      { $set: { kind: "listing-photos" } },
    );
    expect(await media(uploader).mayRead(KEY)).toBe(false);
  });
});

describe("mayReadLogo", () => {
  const logo = crypto.randomUUID();
  beforeEach(async () => {
    await mongo.db.listingUploads.create({
      _id: logo,
      accountId: uploader.id,
      kind: LOGO_KIND,
      contentType: "image/webp",
      size: 10,
    });
  });
  const wear = () =>
    mongo.db.organisations.create({
      _id: own,
      name: "Mairie",
      slug: "mairie",
      kind: "TOWN_HALL",
      city: "Douala",
      countryCode: "CM",
      logoKey: logo,
    });

  test("before it is worn, its uploader alone", async () => {
    expect(await media(uploader).mayReadLogo(logo)).toBe(true);
    for (const v of [null, viewer(AGENT), viewer(MOD)]) {
      expect(await media(v).mayReadLogo(logo)).toBe(false);
    }
  });

  test("once worn, the organisation's members and nobody else", async () => {
    await wear();
    expect(await media(viewer(OWN_ADMIN)).mayReadLogo(logo)).toBe(true);
    expect(await media(viewer(AGENT)).mayReadLogo(logo)).toBe(true);
    for (const v of [
      null,
      uploader,
      viewer("stranger"),
      viewer(OTHER_ADMIN),
      viewer(MOD),
      viewer(AGENT, new Date()),
    ]) {
      expect(await media(v).mayReadLogo(logo)).toBe(false);
    }
  });

  test("an upload of another kind is not read as a logo", async () => {
    expect(await media(uploader).mayReadLogo(KEY)).toBe(false);
  });
});
