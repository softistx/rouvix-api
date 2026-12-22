import { beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { type Viewer, viewerOf } from "@/auth/access";
import { mongo } from "@/config/db";
import type { OrganisationDocument } from "@/modules/organisations";
import { OrganisationRelations } from "@/modules/organisations/organisations.janus";
import { OrganisationsService } from "@/modules/organisations/services/organisations.service";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase } from "~/db";
import { fakeE164, signedIn } from "~/fixtures";
import { refusal } from "~/refusals";
import { RegisterService } from "./register.service";

let kit: AuthApp;
let register: RegisterService;
let organisations: OrganisationsService;
let uploads: Record<string, { accountId: string; kind: string }>;
let declared: Array<{ content: unknown; orgId: ObjectId | undefined }>;
let closed: string[];
let handover: {
  _id: ObjectId;
  listingId: ObjectId;
  orgId: ObjectId | null;
  claimantId: string;
};
let confirmed: string[];
let open: { status: string; claimantId: string } | undefined;
let openCount: number;
let openCounts: number[];
let clock: Date;

beforeEach(async () => {
  await clearDatabase();
  kit = authApp();
  uploads = {};
  declared = [];
  closed = [];
  confirmed = [];
  open = undefined;
  openCount = 0;
  openCounts = [];
  clock = new Date("2026-12-01T12:00:00Z");
  const relations = new OrganisationRelations(kit.auth);
  organisations = new OrganisationsService(mongo, kit.auth, relations, {
    safePlaces: {
      syncPartner: async () => undefined as never,
      dropPartner: async () => undefined,
    },
    uploads: { upload: async (key: string) => uploads[key] },
    now: () => new Date(),
  } as never);
  register = new RegisterService(mongo, {
    listings: {
      declare: async (_viewer: Viewer, input: unknown, orgId?: ObjectId) => {
        declared.push({ content: input, orgId });
        return { _id: new ObjectId() };
      },
      close: async (_viewer: Viewer, id: string) => {
        closed.push(id);
      },
      upload: async (key: string) => uploads[key],
      countOpenOfOrganisation: async () => openCounts.shift() ?? openCount,
    },
    handovers: {
      openOfListing: async () => open,
      find: async (id: string) =>
        id === handover?._id.toHexString() ? handover : undefined,
      confirm: async (_viewer: Viewer, h: { _id: ObjectId }, code: string) => {
        confirmed.push(code);
        return { ...h, claimantId: handover.claimantId };
      },
    },
    now: () => clock,
  } as never);
});

const viewerAt = async (n: number) =>
  viewerOf((await signedIn(kit, { phone: fakeE164(n) })).account);

async function orgOf(
  viewer: Viewer,
  slug: string,
  located = true,
): Promise<OrganisationDocument> {
  const created = await organisations.create(viewer, {
    name: `Mairie ${slug}`,
    kind: "TOWN_HALL",
    slug,
    city: "Douala",
  });
  if (located) {
    await mongo.db.organisations.raw.updateOne(
      { _id: created._id },
      {
        $set: {
          location: { type: "Point", coordinates: [9.7, 4.05] },
          address: "Rue 1",
        },
      },
    );
  }
  const fresh = await mongo.db.organisations.findById(created._id);
  if (fresh === undefined) throw new Error("organisation missing");
  return fresh;
}

const intake = (title = "Sac noir") => ({
  foundAt: "2026-11-30",
  categoryKey: "BAG",
  title,
  photoKeys: [] as string[],
  storage: { shelf: "A", box: "3" },
});

const extra = {
  documentType: null,
  attributes: { colour: "NOIR" },
  questions: [{ prompt: "Marque ?", answer: "Nike" }],
} as never;

describe("intake", () => {
  test("numbers the entries from 1 in order, each with its first event", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const one = await register.intake(viewer, org._id, intake());
    const two = await register.intake(viewer, org._id, intake("Clés"));
    expect([one.number, two.number]).toEqual([1, 2]);
    expect(one.status).toBe("STORED");
    expect(one.events).toMatchObject([{ type: "RECEIVED", by: viewer.id }]);
  });

  test("parallel intakes get distinct numbers", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const entries = await Promise.all(
      [1, 2, 3, 4].map((n) =>
        register.intake(viewer, org._id, intake(`Objet ${n}`)),
      ),
    );
    expect(new Set(entries.map((e) => e.number)).size).toBe(4);
  });

  test("a future day and a photo that is not the agent's own are refused on their fields", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const error = await refusal(
      register.intake(viewer, org._id, {
        ...intake(),
        foundAt: "2026-12-05",
        photoKeys: ["unknown"],
      }),
    );
    expect(error.extensions["code"]).toBe("validation.errors.invalid-input");
    expect(
      (error.extensions["fields"] as Array<{ path: string }>).map(
        (f) => f.path,
      ),
    ).toEqual(["foundAt", "photoKeys.0"]);
  });

  test("accepts the agent's own photo upload", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const key = crypto.randomUUID();
    uploads[key] = { accountId: viewer.id, kind: "listing-photos" };
    const entry = await register.intake(viewer, org._id, {
      ...intake(),
      photoKeys: [key],
    });
    expect(entry.photoKeys).toEqual([key]);
  });
});

describe("isolation", () => {
  test("another organisation's entry is not found by any operation", async () => {
    const a = await viewerAt(1);
    const b = await viewerAt(2);
    const orgA = await orgOf(a, "mairie-a");
    const orgB = await orgOf(b, "mairie-b");
    const entry = await register.intake(a, orgA._id, intake());
    const id = entry._id.toHexString();
    const code = "register.errors.entry-not-found";
    const attempts: Array<Promise<unknown>> = [
      register.get(orgB._id, id),
      register.edit(b, orgB._id, id, { title: "Pris" }, entry.version),
      register.publish(b, orgB, id, extra),
      register.handOver(
        b,
        orgB._id,
        id,
        new ObjectId().toHexString(),
        "123456",
      ),
      register.transfer(b, orgB._id, id, "POLICE"),
      register.destroy(b, orgB, id),
    ];
    const errors = await Promise.all(attempts.map((a) => refusal(a)));
    for (const error of errors) expect(error.extensions["code"]).toBe(code);
    expect((await register.get(orgA._id, id)).status).toBe("STORED");
    expect(
      (await register.list(orgB._id, { first: 10, after: null })).totalCount,
    ).toBe(0);
  });

  test("an id that is no object id is not found", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const error = await refusal(register.get(org._id, "nope"));
    expect(error.extensions["code"]).toBe("register.errors.entry-not-found");
  });
});

describe("edit", () => {
  test("changes the fields under the version, and keeps the history", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const entry = await register.intake(viewer, org._id, intake());
    const edited = await register.edit(
      viewer,
      org._id,
      entry._id.toHexString(),
      { title: "Sac gris", receivedFrom: null },
      entry.version,
    );
    expect(edited.title).toBe("Sac gris");
    expect(edited.events.map((e) => e.type)).toEqual(["RECEIVED", "EDITED"]);
  });

  test("a stale version is refused", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const entry = await register.intake(viewer, org._id, intake());
    const id = entry._id.toHexString();
    await register.edit(
      viewer,
      org._id,
      id,
      { title: "Titre un" },
      entry.version,
    );
    const error = await refusal(
      register.edit(
        viewer,
        org._id,
        id,
        { title: "Titre deux" },
        entry.version,
      ),
    );
    expect(error.extensions["code"]).toBe("register.errors.stale-version");
  });
});

describe("publish", () => {
  test("declares a FOUND listing kept at the organisation and links it", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const entry = await register.intake(viewer, org._id, intake());
    const published = await register.publish(
      viewer,
      org,
      entry._id.toHexString(),
      extra,
    );
    expect(published.status).toBe("PUBLISHED");
    expect(published.listingId).not.toBeNull();
    expect(declared).toHaveLength(1);
    expect(declared[0]?.orgId).toEqual(org._id);
    expect(declared[0]?.content).toMatchObject({
      kind: "FOUND",
      publish: true,
      place: { keptAt: "AT_ORGANISATION" },
    });
  });

  test("an organisation without a map point cannot publish", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a", false);
    const entry = await register.intake(viewer, org._id, intake());
    const error = await refusal(
      register.publish(viewer, org, entry._id.toHexString(), extra),
    );
    expect(error.extensions["code"]).toBe("organisations.errors.no-location");
    expect(declared).toHaveLength(0);
  });

  test("a published entry edits only where it lies, not its words", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const entry = await register.intake(viewer, org._id, intake());
    const id = entry._id.toHexString();
    const published = await register.publish(viewer, org, id, extra);
    const error = await refusal(
      register.edit(viewer, org._id, id, { title: "Autre" }, published.version),
    );
    expect(error.extensions["code"]).toBe("register.errors.invalid-status");
    const moved = await register.edit(
      viewer,
      org._id,
      id,
      { storage: { shelf: "B", box: null } },
      published.version,
    );
    expect(moved.storage).toEqual({ shelf: "B", box: null });
  });

  test("two publishes at once leave one winner and close the other's listing", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const entry = await register.intake(viewer, org._id, intake());
    const id = entry._id.toHexString();
    const settled = await Promise.allSettled([
      register.publish(viewer, org, id, extra),
      register.publish(viewer, org, id, extra),
    ]);
    expect(settled.filter((s) => s.status === "fulfilled")).toHaveLength(1);
    expect((await register.get(org._id, id)).status).toBe("PUBLISHED");
    expect(closed.length).toBe(declared.length - 1);
  });
});

describe("hand over", () => {
  test("confirms the entry's own handover and marks it handed over", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const entry = await register.intake(viewer, org._id, intake());
    const id = entry._id.toHexString();
    const published = await register.publish(viewer, org, id, extra);
    const claimant = await viewerAt(2);
    handover = {
      _id: new ObjectId(),
      listingId: published.listingId as ObjectId,
      orgId: org._id,
      claimantId: claimant.id,
    };
    const done = await register.handOver(
      viewer,
      org._id,
      id,
      handover._id.toHexString(),
      "123456",
    );
    expect(done.status).toBe("HANDED_OVER");
    expect(done.handedOverTo).toBe(claimant.id);
    expect(confirmed).toEqual(["123456"]);
  });

  test("a handover of another listing is not found, and nothing is confirmed", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const entry = await register.intake(viewer, org._id, intake());
    const id = entry._id.toHexString();
    await register.publish(viewer, org, id, extra);
    handover = {
      _id: new ObjectId(),
      listingId: new ObjectId(),
      orgId: org._id,
      claimantId: "claimant-1",
    };
    const error = await refusal(
      register.handOver(viewer, org._id, id, handover._id.toHexString(), "1"),
    );
    expect(error.extensions["code"]).toBe("register.errors.handover-not-found");
    expect(confirmed).toEqual([]);
  });

  test("a stored entry cannot be handed over", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const entry = await register.intake(viewer, org._id, intake());
    const error = await refusal(
      register.handOver(
        viewer,
        org._id,
        entry._id.toHexString(),
        new ObjectId().toHexString(),
        "1",
      ),
    );
    expect(error.extensions["code"]).toBe("register.errors.invalid-status");
  });
});

describe("transfer and destroy", () => {
  test("a transfer closes the listing and records the target", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const entry = await register.intake(viewer, org._id, intake());
    const id = entry._id.toHexString();
    await register.publish(viewer, org, id, extra);
    const done = await register.transfer(viewer, org._id, id, "POLICE");
    expect(done).toMatchObject({
      status: "TRANSFERRED",
      transferredTo: "POLICE",
    });
    expect(closed).toHaveLength(1);
    const again = await refusal(
      register.transfer(viewer, org._id, id, "ISSUER"),
    );
    expect(again.extensions["code"]).toBe("register.errors.invalid-status");
  });

  test("destruction waits for the organisation's delay", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const entry = await register.intake(viewer, org._id, intake());
    const id = entry._id.toHexString();
    const early = await refusal(register.destroy(viewer, org, id));
    expect(early.extensions["code"]).toBe("register.errors.too-early");
    expect(early.extensions["params"]).toEqual({
      days: org.destructionDelayDays,
    });
    clock = new Date(
      clock.getTime() + (org.destructionDelayDays + 1) * 86_400_000,
    );
    const done = await register.destroy(viewer, org, id);
    expect(done.status).toBe("DESTROYED");
  });

  test("two destructions at once leave one winner", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const entry = await register.intake(viewer, org._id, intake());
    clock = new Date(
      clock.getTime() + (org.destructionDelayDays + 1) * 86_400_000,
    );
    const settled = await Promise.allSettled([
      register.destroy(viewer, org, entry._id.toHexString()),
      register.destroy(viewer, org, entry._id.toHexString()),
    ]);
    expect(settled.filter((s) => s.status === "fulfilled")).toHaveLength(1);
    const entryNow = await register.get(org._id, entry._id.toHexString());
    expect(entryNow.events.filter((e) => e.type === "DESTROYED")).toHaveLength(
      1,
    );
  });
});

describe("list", () => {
  test("newest first, one status when given", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    await register.intake(viewer, org._id, intake("Objet A"));
    const two = await register.intake(viewer, org._id, intake("Objet B"));
    await register.transfer(viewer, org._id, two._id.toHexString(), "POLICE");
    const all = await register.list(org._id, { first: 10, after: null });
    expect(all.edges.map((e) => e.node.number)).toEqual([2, 1]);
    const stored = await register.list(
      org._id,
      { first: 10, after: null },
      { status: "STORED" },
    );
    expect(stored.totalCount).toBe(1);
  });
});

describe("publish limit", () => {
  test("an unverified organisation holding 10 open items publishes no more; the badge lifts it", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const entry = await register.intake(viewer, org._id, intake());
    const id = entry._id.toHexString();
    openCount = 10;
    const error = await refusal(register.publish(viewer, org, id, extra));
    expect(error.extensions["code"]).toBe("register.errors.publish-limit");
    expect(error.extensions["params"]).toMatchObject({ max: 10 });
    expect(declared).toHaveLength(0);
    openCount = 9;
    expect((await register.publish(viewer, org, id, extra)).status).toBe(
      "PUBLISHED",
    );
    const second = await register.intake(viewer, org._id, intake("Clés"));
    openCount = 50;
    const verified = { ...org, verifiedAt: new Date() };
    const lifted = await register.publish(
      viewer,
      verified,
      second._id.toHexString(),
      extra,
    );
    expect(lifted.status).toBe("PUBLISHED");
  });

  test("a publish that tips the organisation over the cap closes its listing", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const entry = await register.intake(viewer, org._id, intake());
    openCounts = [9, 11];
    const error = await refusal(
      register.publish(viewer, org, entry._id.toHexString(), extra),
    );
    expect(error.extensions["code"]).toBe("register.errors.publish-limit");
    expect(declared).toHaveLength(1);
    expect(closed).toHaveLength(1);
    const kept = await register.get(org._id, entry._id.toHexString());
    expect(kept.status).toBe("STORED");
  });

  test("a verified organisation is not recounted", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const entry = await register.intake(viewer, org._id, intake());
    openCounts = [99, 99];
    const verified = { ...org, verifiedAt: new Date() };
    const done = await register.publish(
      viewer,
      verified,
      entry._id.toHexString(),
      extra,
    );
    expect(done.status).toBe("PUBLISHED");
    expect(closed).toHaveLength(0);
  });
});

describe("hand over atomicity", () => {
  async function published() {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const entry = await register.intake(viewer, org._id, intake());
    const id = entry._id.toHexString();
    const done = await register.publish(viewer, org, id, extra);
    const claimant = await viewerAt(2);
    handover = {
      _id: new ObjectId(),
      listingId: done.listingId as ObjectId,
      orgId: org._id,
      claimantId: claimant.id,
    };
    return { viewer, org, id, claimant };
  }

  test("the handovers' port marks the published entry, and never throws on another", async () => {
    const { viewer, org, id, claimant } = await published();
    await register.handedOver(viewer, handover as never);
    const marked = await register.get(org._id, id);
    expect(marked).toMatchObject({
      status: "HANDED_OVER",
      handedOverTo: claimant.id,
    });
    await register.handedOver(viewer, handover as never);
    await register.handedOver(viewer, {
      ...handover,
      listingId: new ObjectId(),
    } as never);
    expect((await register.get(org._id, id)).status).toBe("HANDED_OVER");
  });

  test("a handover already confirmed only moves the entry, with no new confirm", async () => {
    const { viewer, org, id } = await published();
    (handover as { status?: string }).status = "CONFIRMED";
    const done = await register.handOver(
      viewer,
      org._id,
      id,
      handover._id.toHexString(),
      "0",
    );
    expect(done.status).toBe("HANDED_OVER");
    expect(confirmed).toEqual([]);
  });

  test("a transfer or a destroy is refused beside an agreed handover, the entry staying published", async () => {
    const { viewer, org, id } = await published();
    open = { status: "AGREED", claimantId: handover.claimantId };
    const transfer = await refusal(
      register.transfer(viewer, org._id, id, "POLICE"),
    );
    expect(transfer.extensions["code"]).toBe("register.errors.invalid-status");
    const entry = await register.get(org._id, id);
    expect(entry.status).toBe("PUBLISHED");
    expect(entry.events.map((e) => e.type)).toEqual(["RECEIVED", "PUBLISHED"]);
    expect(closed).toHaveLength(0);
  });

  test("a transfer beside a confirmed handover leaves the entry handed over", async () => {
    const { viewer, org, id, claimant } = await published();
    open = { status: "CONFIRMED", claimantId: claimant.id };
    const error = await refusal(
      register.transfer(viewer, org._id, id, "POLICE"),
    );
    expect(error.extensions["code"]).toBe("register.errors.invalid-status");
    expect(await register.get(org._id, id)).toMatchObject({
      status: "HANDED_OVER",
      handedOverTo: claimant.id,
    });
  });
});
