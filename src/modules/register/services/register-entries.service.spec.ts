import { beforeEach, describe, expect, test } from "bun:test";
import { mongo } from "@/config/db";
import { refusal } from "~/refusals";
import {
  extra,
  intake,
  type RegisterKit,
  registerKit,
} from "~/register-service";
import { RegisterService } from "./register.service";

let kit: RegisterKit;
let register: RegisterService;
let viewerAt: RegisterKit["viewerAt"];
let orgOf: RegisterKit["orgOf"];

beforeEach(async () => {
  kit = await registerKit();
  register = new RegisterService(mongo, kit.deps);
  viewerAt = kit.viewerAt;
  orgOf = kit.orgOf;
});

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
    kit.state.uploads[key] = { accountId: viewer.id, kind: "listing-photos" };
    const entry = await register.intake(viewer, org._id, {
      ...intake(),
      photoKeys: [key],
    });
    expect(entry.photoKeys).toEqual([key]);
  });
});

describe("get", () => {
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
});

describe("documents", () => {
  const DOC = "00000000-0000-4000-8000-0000000000d1";
  const DOC2 = "00000000-0000-4000-8000-0000000000d2";
  const uploaded = (accountId: string, ...keys: string[]) => {
    for (const key of keys) {
      kit.state.uploads[key] = { accountId, kind: "organisation-documents" };
    }
    return keys;
  };
  const fieldsOf = async (failing: Promise<unknown>) =>
    ((await refusal(failing)).extensions["fields"] as Array<{ path: string }>)
      .map((field) => field.path)
      .sort();

  test("an intake keeps the agent's own documents, none left out", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const bare = await register.intake(viewer, org._id, intake());
    expect(bare.documentKeys).toEqual([]);
    const documentKeys = uploaded(viewer.id, DOC);
    const entry = await register.intake(viewer, org._id, {
      ...intake(),
      documentKeys,
    });
    expect(entry.documentKeys).toEqual([DOC]);
  });

  test("another's upload, a photo, a doubled key and a carried one are refused", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const attempt = (documentKeys: string[]) =>
      fieldsOf(register.intake(viewer, org._id, { ...intake(), documentKeys }));
    uploaded((await viewerAt(2)).id, DOC);
    expect(await attempt([DOC])).toEqual(["documentKeys.0"]);
    kit.state.uploads[DOC] = { accountId: viewer.id, kind: "listing-photos" };
    expect(await attempt([DOC])).toEqual(["documentKeys.0"]);
    uploaded(viewer.id, DOC, DOC2);
    expect(await attempt([DOC, DOC])).toEqual(["documentKeys.1"]);
    await register.intake(viewer, org._id, {
      ...intake(),
      documentKeys: [DOC],
    });
    expect(await attempt([DOC])).toEqual(["documentKeys.0"]);
    await mongo.db.organisations.raw.updateOne(
      { _id: org._id },
      { $set: { verificationDocuments: [{ key: DOC2 }] } },
    );
    expect(await attempt([DOC2])).toEqual(["documentKeys.0"]);
  });

  test("two intakes racing for one document leave one entry", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const documentKeys = uploaded(viewer.id, DOC);
    const settled = await Promise.allSettled(
      [1, 2].map(() =>
        register.intake(viewer, org._id, { ...intake(), documentKeys }),
      ),
    );
    expect(settled.filter((s) => s.status === "fulfilled")).toHaveLength(1);
  });

  test("an edit keeps the entry's own, while published too", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const entry = await register.intake(viewer, org._id, {
      ...intake(),
      documentKeys: uploaded(viewer.id, DOC),
    });
    const id = entry._id.toHexString();
    const published = await register.publish(viewer, org, id, extra);
    const colleague = await viewerAt(2);
    const edited = await register.edit(
      colleague,
      org._id,
      id,
      { documentKeys: [DOC, ...uploaded(colleague.id, DOC2)] },
      published.version,
    );
    expect(edited.documentKeys).toEqual([DOC, DOC2]);
    const kept = await register.edit(
      colleague,
      org._id,
      id,
      { receivedFrom: "Un passant" },
      edited.version,
    );
    expect(kept.documentKeys).toEqual([DOC, DOC2]);
  });
});
