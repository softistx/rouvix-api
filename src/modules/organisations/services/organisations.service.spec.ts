import { beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { viewerOf } from "@/auth/access";
import { mongo } from "@/config/db";
import { scoped } from "@/tenancy";
import { type AuthApp, authApp } from "~/auth";
import { cameroon } from "~/countries";
import { clearDatabase } from "~/db";
import { fakeE164, signedIn } from "~/fixtures";
import { refusal } from "~/refusals";
import { OrganisationRelations } from "../organisations.janus";
import { OrganisationsService } from "./organisations.service";

let kit: AuthApp;
let service: OrganisationsService;
let uploadRows: Record<string, { accountId: string; kind: string }>;
let partners: string[];
let deposited: Set<string>;
let attachable: Set<string>;
let dropped: string[];

beforeEach(async () => {
  await clearDatabase();
  kit = authApp();
  uploadRows = {};
  partners = [];
  deposited = new Set();
  attachable = new Set();
  dropped = [];
  service = new OrganisationsService(
    mongo,
    kit.auth,
    new OrganisationRelations(kit.auth),
    {
      safePlaces: {
        syncPartner: async (org: { _id: ObjectId; name: string }) => {
          partners.push(`sync:${org.name}`);
          return undefined as never;
        },
        dropPartner: async (id: ObjectId) => {
          partners.push(`drop:${id.toHexString()}`);
        },
      },
      uploads: { upload: async (key: string) => uploadRows[key] },
      deposits: { documentKeysCarried: async () => deposited },
      logos: {
        attachable: async (_viewer: unknown, key: string) =>
          attachable.has(key),
        drop: async (key: string) => {
          dropped.push(key);
          return true;
        },
      },
      now: () => new Date(),
    } as never,
  );
});

const input = (slug: string) => ({
  name: `Mairie ${slug}`,
  kind: "TOWN_HALL" as const,
  slug,
  city: "Douala",
});

const viewerAt = async (n: number) =>
  viewerOf((await signedIn(kit, { phone: fakeE164(n) })).account, cameroon);

describe("create", () => {
  test("makes the organisation, its creator becoming an active admin of it", async () => {
    const viewer = await viewerAt(1);
    const organisation = await service.create(viewer, input("mairie-douala"));
    expect(organisation).toMatchObject({
      slug: "mairie-douala",
      countryCode: "CM",
      verifiedAt: null,
    });
    const members = await scoped(mongo.db.members, organisation._id).findMany(
      {},
    );
    expect(members).toMatchObject([
      {
        accountId: viewer.id,
        role: "ADMIN",
        status: "ACTIVE",
        email: viewer.email.toLowerCase(),
        phone: null,
      },
    ]);
    expect(await service.ofViewer(viewer)).toMatchObject([
      { role: "ADMIN", organisation: { slug: "mairie-douala" } },
    ]);
  });

  test("a taken slug is refused on `slug`, and grants nothing", async () => {
    const first = await viewerAt(1);
    const second = await viewerAt(2);
    await service.create(first, input("mairie"));
    const error = await refusal(service.create(second, input("mairie")));
    expect(error.extensions["code"]).toBe("organisations.errors.slug-taken");
    expect(await service.ofViewer(second)).toEqual([]);
  });

  test("two creations of one slug at once make one organisation, the loser holds no right", async () => {
    const [a, b] = [await viewerAt(1), await viewerAt(2)];
    const settled = await Promise.allSettled([
      service.create(a, input("race")),
      service.create(b, input("race")),
    ]);
    expect(settled.filter((s) => s.status === "fulfilled")).toHaveLength(1);
    expect(await mongo.db.organisations.count({ slug: "race" })).toBe(1);
    const held = [
      ...(await service.ofViewer(a)),
      ...(await service.ofViewer(b)),
    ];
    expect(held).toHaveLength(1);
  });
});

describe("reserved slugs", () => {
  test("a slug that is a UI route is refused before anything is granted", async () => {
    const viewer = await viewerAt(1);
    const error = await refusal(service.create(viewer, input("settings")));
    expect(error.extensions["code"]).toBe("organisations.errors.slug-reserved");
    expect(await service.ofViewer(viewer)).toEqual([]);
    expect(await mongo.db.organisations.count({})).toBe(0);
  });
});

describe("bySlug and ofViewer", () => {
  test("finds an organisation by slug, and none by a wrong one", async () => {
    await service.create(await viewerAt(1), input("mairie"));
    expect((await service.bySlug("mairie"))?.slug).toBe("mairie");
    expect(await service.bySlug("autre")).toBeUndefined();
  });

  test("lists only the organisations the viewer works in, by name", async () => {
    const viewer = await viewerAt(1);
    const other = await viewerAt(2);
    await service.create(viewer, input("b-ville"));
    await service.create(viewer, input("a-ville"));
    await service.create(other, input("c-ville"));
    const held = await service.ofViewer(viewer);
    expect(held.map((h) => h.organisation.slug)).toEqual([
      "a-ville",
      "b-ville",
    ]);
    expect(await service.ofViewer(await viewerAt(3))).toEqual([]);
  });
});

const POINT = { latitude: 4.05, longitude: 9.7 };
const DOC = "11111111-1111-4111-8111-111111111111";
const DOC2 = "22222222-2222-4222-8222-222222222222";
const upload = (
  accountId: string,
  key = DOC,
  kind = "organisation-documents",
) => {
  uploadRows[key] = { accountId, kind };
  return key;
};
const verify = (id: ObjectId) =>
  mongo.db.organisations.raw.updateOne(
    { _id: id },
    { $set: { verifiedAt: new Date(), verificationStatus: "VERIFIED" } },
  );

describe("update", () => {
  test("changes the profile and bumps the version; a stale version is refused", async () => {
    const viewer = await viewerAt(1);
    const org = await service.create(viewer, input("mairie"));
    const updated = await service.update(
      viewer,
      org._id,
      { address: "Rue 1", location: POINT, hours: "8h-16h" },
      org.version,
    );
    expect(updated).toMatchObject({
      address: "Rue 1",
      hours: "8h-16h",
      location: { type: "Point", coordinates: [9.7, 4.05] },
    });
    expect(updated.version).toBe(org.version + 1);
    const error = await refusal(
      service.update(viewer, org._id, { hours: "x" }, org.version),
    );
    expect(error.extensions["code"]).toBe("organisations.errors.stale-version");
  });

  test("a safe place keeps its partner place in step and cannot lose its point", async () => {
    const viewer = await viewerAt(1);
    const org = await service.create(viewer, input("mairie"));
    const set = await service.update(
      viewer,
      org._id,
      { address: "Rue 1", location: POINT },
      org.version,
    );
    await verify(org._id);
    await service.setSafePlace(viewer, org._id, true);
    expect(partners).toEqual(["sync:Mairie mairie"]);
    const current = await mongo.db.organisations.getById(org._id);
    const renamed = await service.update(
      viewer,
      org._id,
      { name: "Mairie centrale" },
      current.version,
    );
    expect(partners.at(-1)).toBe("sync:Mairie centrale");
    const error = await refusal(
      service.update(viewer, org._id, { location: null }, renamed.version),
    );
    expect(error.extensions["code"]).toBe("organisations.errors.no-location");
    expect(set.isSafePlace).toBe(false);
  });
});

describe("update, the organisation's mark", () => {
  const made = async () => {
    const viewer = await viewerAt(1);
    const org = await service.create(viewer, input("mairie"));
    const [first, second] = [crypto.randomUUID(), crypto.randomUUID()];
    attachable.add(first).add(second);
    return { viewer, org, first, second };
  };

  test("a picture and a symbol replace each other, and the picture left is dropped", async () => {
    const { viewer, org, first, second } = await made();
    expect(org).toMatchObject({ logoKey: null, iconName: null });
    let now = await service.update(
      viewer,
      org._id,
      { logoKey: first },
      org.version,
    );
    now = await service.update(
      viewer,
      org._id,
      { logoKey: second },
      now.version,
    );
    expect(dropped).toEqual([first]);
    now = await service.update(
      viewer,
      org._id,
      { iconName: "fa/solid/building" },
      now.version,
    );
    expect(now).toMatchObject({
      logoKey: null,
      iconName: "fa/solid/building",
    });
    expect(dropped).toEqual([first, second]);
  });

  test("left out changes nothing and null removes", async () => {
    const { viewer, org, first } = await made();
    let now = await service.update(
      viewer,
      org._id,
      { logoKey: first },
      org.version,
    );
    now = await service.update(viewer, org._id, { hours: "8h" }, now.version);
    expect(now.logoKey).toBe(first);
    // The current key sent back is not checked again.
    attachable.clear();
    now = await service.update(
      viewer,
      org._id,
      { logoKey: first },
      now.version,
    );
    expect(dropped).toEqual([]);
    now = await service.update(viewer, org._id, { logoKey: null }, now.version);
    expect(now.logoKey).toBeNull();
    expect(dropped).toEqual([first]);
  });

  test("both at once, and an upload that cannot be attached, are refused and drop nothing", async () => {
    const { viewer, org, first } = await made();
    const both = await refusal(
      service.update(
        viewer,
        org._id,
        { logoKey: first, iconName: "fa/solid/building" },
        org.version,
      ),
    );
    expect(both.extensions["code"]).toBe("organisations.errors.logo-and-icon");
    const unknown = await refusal(
      service.update(
        viewer,
        org._id,
        { logoKey: crypto.randomUUID() },
        org.version,
      ),
    );
    expect(unknown.extensions["code"]).toBe(
      "organisations.errors.logo-not-found",
    );
    expect(dropped).toEqual([]);
  });

  test("an upload another organisation wears is refused by the index", async () => {
    const { viewer, org, first } = await made();
    const second = await service.create(viewer, input("autre"));
    await service.update(viewer, org._id, { logoKey: first }, org.version);
    const error = await refusal(
      service.update(viewer, second._id, { logoKey: first }, second.version),
    );
    expect(error.extensions["code"]).toBe(
      "organisations.errors.logo-not-found",
    );
  });

  test("an organisation written before the fields is updated as any other", async () => {
    const { viewer, org } = await made();
    await mongo.db.organisations.raw.updateOne(
      { _id: org._id },
      { $unset: { logoKey: "", iconName: "" } },
    );
    const updated = await service.update(
      viewer,
      org._id,
      { hours: "8h" },
      org.version,
    );
    expect(updated.hours).toBe("8h");
    expect(dropped).toEqual([]);
  });
});

describe("requestVerification", () => {
  test("puts the status at REQUESTED with the documents", async () => {
    const viewer = await viewerAt(1);
    const org = await service.create(viewer, input("mairie"));
    const done = await service.requestVerification(viewer, org, [
      upload(viewer.id),
    ]);
    expect(done).toMatchObject({
      verificationStatus: "REQUESTED",
      verificationDocuments: [{ key: DOC }],
      verifiedAt: null,
    });
  });

  test("refuses a document that is not the requester's own, of another kind, unknown or doubled", async () => {
    const viewer = await viewerAt(1);
    const other = await viewerAt(2);
    const org = await service.create(viewer, input("mairie"));
    upload(other.id, DOC);
    upload(viewer.id, DOC2, "listing-photos");
    for (const keys of [
      [DOC],
      [DOC2],
      ["33333333-3333-4333-8333-333333333333"],
      [],
    ]) {
      const error = await refusal(
        service.requestVerification(viewer, org, keys),
      );
      expect(error.extensions["code"]).toBe("validation.errors.invalid-input");
    }
    expect(
      (await mongo.db.organisations.getById(org._id)).verificationStatus,
    ).toBe("NONE");
  });

  test("refuses a document a register entry carries", async () => {
    const viewer = await viewerAt(1);
    const org = await service.create(viewer, input("mairie"));
    deposited.add(upload(viewer.id));
    const error = await refusal(
      service.requestVerification(viewer, org, [DOC]),
    );
    expect(error.extensions["code"]).toBe("validation.errors.invalid-input");
  });

  test("two parallel requests leave one winner and one verification-pending", async () => {
    const viewer = await viewerAt(1);
    const org = await service.create(viewer, input("mairie"));
    upload(viewer.id, DOC);
    upload(viewer.id, DOC2);
    const results = await Promise.allSettled([
      service.requestVerification(viewer, org, [DOC]),
      service.requestVerification(viewer, org, [DOC2]),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = results.find((r) => r.status === "rejected");
    expect((lost as PromiseRejectedResult).reason.extensions.code).toBe(
      "organisations.errors.verification-pending",
    );
  });

  test("a verified organisation cannot ask again; a rejected one can", async () => {
    const viewer = await viewerAt(1);
    const org = await service.create(viewer, input("mairie"));
    await mongo.db.organisations.raw.updateOne(
      { _id: org._id },
      { $set: { verificationStatus: "REJECTED" } },
    );
    const again = await mongo.db.organisations.getById(org._id);
    await service.requestVerification(viewer, again, [upload(viewer.id)]);
    await verify(org._id);
    const verified = await mongo.db.organisations.getById(org._id);
    const error = await refusal(
      service.requestVerification(viewer, verified, [upload(viewer.id, DOC2)]),
    );
    expect(error.extensions["code"]).toBe(
      "organisations.errors.already-verified",
    );
  });

  test("a document already carried by an organisation is refused", async () => {
    const viewer = await viewerAt(1);
    const a = await service.create(viewer, input("mairie-a"));
    const b = await service.create(viewer, input("mairie-b"));
    upload(viewer.id);
    await service.requestVerification(viewer, a, [DOC]);
    const error = await refusal(service.requestVerification(viewer, b, [DOC]));
    expect(error.extensions["code"]).toBe("validation.errors.invalid-input");
  });

  test("two organisations attaching one key at once leave one carrier and one refusal", async () => {
    const viewer = await viewerAt(1);
    const a = await service.create(viewer, input("mairie-a"));
    const b = await service.create(viewer, input("mairie-b"));
    upload(viewer.id);
    const results = await Promise.allSettled([
      service.requestVerification(viewer, a, [DOC]),
      service.requestVerification(viewer, b, [DOC]),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = results.find((r) => r.status === "rejected");
    expect((lost as PromiseRejectedResult).reason.extensions.code).toBe(
      "validation.errors.invalid-input",
    );
    expect(
      await mongo.db.organisations.count({ "verificationDocuments.key": DOC }),
    ).toBe(1);
  });
});

describe("setSafePlace", () => {
  test("needs the badge, then a point and an address", async () => {
    const viewer = await viewerAt(1);
    const org = await service.create(viewer, input("mairie"));
    const unverified = await refusal(
      service.setSafePlace(viewer, org._id, true),
    );
    expect(unverified.extensions["code"]).toBe(
      "organisations.errors.not-verified",
    );
    await verify(org._id);
    const noPoint = await refusal(service.setSafePlace(viewer, org._id, true));
    expect(noPoint.extensions["code"]).toBe("organisations.errors.no-location");
    expect(partners).toEqual([]);
  });

  test("flags with a partner place, and withdraws it", async () => {
    const viewer = await viewerAt(1);
    const org = await service.create(viewer, input("mairie"));
    await service.update(
      viewer,
      org._id,
      { address: "Rue 1", location: POINT },
      org.version,
    );
    await verify(org._id);
    const on = await service.setSafePlace(viewer, org._id, true);
    expect(on.isSafePlace).toBe(true);
    const off = await service.setSafePlace(viewer, org._id, false);
    expect(off.isSafePlace).toBe(false);
    expect(partners).toEqual([
      "sync:Mairie mairie",
      `drop:${org._id.toHexString()}`,
    ]);
  });
});

describe("publicBySlug", () => {
  test("finds the page, and an unknown slug is organisation-not-found", async () => {
    await service.create(await viewerAt(1), input("mairie"));
    expect((await service.publicBySlug("mairie")).slug).toBe("mairie");
    const error = await refusal(service.publicBySlug("autre"));
    expect(error.extensions["code"]).toBe(
      "organisations.errors.organisation-not-found",
    );
  });
});

describe("find", () => {
  test("gives the organisation of an id, and nothing for an unknown one", async () => {
    const created = await service.create(await viewerAt(1), input("mairie-a"));
    expect((await service.find(created._id))?.slug).toBe("mairie-a");
    expect(await service.find(new ObjectId())).toBeUndefined();
  });
});
