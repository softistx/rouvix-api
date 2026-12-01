import { beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import { mongo } from "@/config/db";
import { AuditLog } from "@/modules/moderation";
import { clearDatabase } from "~/db";
import { DOCUMENT_KIND } from "../organisations.media";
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

// Admins of `own` only; `mod` is the moderator.
const access = {
  isOrgAdmin: async (v: Viewer, id: ObjectId) =>
    v.id === "own-admin"
      ? id.equals(own)
      : v.id === "other-admin" && id.equals(other),
  isModerator: async (v: Viewer) => v.id === MOD,
};
const media = (v: Viewer | null) =>
  new OrganisationMedia({
    viewer: v,
    access,
    mongo,
    audit: new AuditLog(mongo, () => new Date()),
  });

beforeEach(async () => {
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
    expect(await media(viewer("own-admin")).mayRead(KEY)).toBe(true);
    expect(await media(viewer(MOD)).mayRead(KEY)).toBe(true);
  });

  test("an allowed read of an attached document is audited, a refusal is not", async () => {
    await attach();
    await media(viewer("other-admin")).mayRead(KEY);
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

  test("another organisation's admin reads nothing", async () => {
    await attach();
    expect(await media(viewer("other-admin")).mayRead(KEY)).toBe(false);
  });

  test("a document of another kind is not read as an upload", async () => {
    await mongo.db.listingUploads.raw.updateOne(
      { _id: KEY as never },
      { $set: { kind: "listing-photos" } },
    );
    expect(await media(uploader).mayRead(KEY)).toBe(false);
  });
});
