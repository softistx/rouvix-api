import { beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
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
    expect(kit.state.declared).toHaveLength(1);
    expect(kit.state.declared[0]?.orgId).toEqual(org._id);
    expect(kit.state.declared[0]?.content).toMatchObject({
      kind: "FOUND",
      publish: true,
      place: { keptAt: "AT_ORGANISATION" },
    });
  });

  test("trusts the entry's own photos, not a key the request adds", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const entry = await register.intake(viewer, org._id, intake());
    const held = crypto.randomUUID();
    await mongo.db.registerEntries.raw.updateOne(
      { _id: entry._id },
      { $set: { photoKeys: [held] } },
    );
    await register.publish(viewer, org, entry._id.toHexString(), {
      ...(extra as object),
      photoKeys: [crypto.randomUUID()],
    } as never);
    expect(kit.state.declared[0]?.trusted).toEqual({ trustedKeys: [held] });
  });

  test("an organisation without a map point cannot publish", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a", false);
    const entry = await register.intake(viewer, org._id, intake());
    const error = await refusal(
      register.publish(viewer, org, entry._id.toHexString(), extra),
    );
    expect(error.extensions["code"]).toBe("organisations.errors.no-location");
    expect(kit.state.declared).toHaveLength(0);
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
    expect(kit.state.closed.length).toBe(kit.state.declared.length - 1);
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
    kit.state.handover = {
      _id: new ObjectId(),
      listingId: published.listingId as ObjectId,
      orgId: org._id,
      claimantId: claimant.id,
    };
    const done = await register.handOver(
      viewer,
      org._id,
      id,
      kit.state.handover._id.toHexString(),
      "123456",
    );
    expect(done.status).toBe("HANDED_OVER");
    expect(done.handedOverTo).toBe(claimant.id);
    expect(kit.state.confirmed).toEqual(["123456"]);
  });

  test("a handover of another listing is not found, and nothing is confirmed", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const entry = await register.intake(viewer, org._id, intake());
    const id = entry._id.toHexString();
    await register.publish(viewer, org, id, extra);
    kit.state.handover = {
      _id: new ObjectId(),
      listingId: new ObjectId(),
      orgId: org._id,
      claimantId: "claimant-1",
    };
    const error = await refusal(
      register.handOver(
        viewer,
        org._id,
        id,
        kit.state.handover._id.toHexString(),
        "1",
      ),
    );
    expect(error.extensions["code"]).toBe("register.errors.handover-not-found");
    expect(kit.state.confirmed).toEqual([]);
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

describe("publish limit", () => {
  test("an unverified organisation holding 10 open items publishes no more; the badge lifts it", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const entry = await register.intake(viewer, org._id, intake());
    const id = entry._id.toHexString();
    kit.state.openCount = 10;
    const error = await refusal(register.publish(viewer, org, id, extra));
    expect(error.extensions["code"]).toBe("register.errors.publish-limit");
    expect(error.extensions["params"]).toMatchObject({ max: 10 });
    expect(kit.state.declared).toHaveLength(0);
    kit.state.openCount = 9;
    expect((await register.publish(viewer, org, id, extra)).status).toBe(
      "PUBLISHED",
    );
    const second = await register.intake(viewer, org._id, intake("Clés"));
    kit.state.openCount = 50;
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
    kit.state.openCounts = [9, 11];
    const error = await refusal(
      register.publish(viewer, org, entry._id.toHexString(), extra),
    );
    expect(error.extensions["code"]).toBe("register.errors.publish-limit");
    expect(kit.state.declared).toHaveLength(1);
    expect(kit.state.closed).toHaveLength(1);
    const kept = await register.get(org._id, entry._id.toHexString());
    expect(kept.status).toBe("STORED");
  });

  test("a verified organisation is not recounted", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const entry = await register.intake(viewer, org._id, intake());
    kit.state.openCounts = [99, 99];
    const verified = { ...org, verifiedAt: new Date() };
    const done = await register.publish(
      viewer,
      verified,
      entry._id.toHexString(),
      extra,
    );
    expect(done.status).toBe("PUBLISHED");
    expect(kit.state.closed).toHaveLength(0);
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
    kit.state.handover = {
      _id: new ObjectId(),
      listingId: done.listingId as ObjectId,
      orgId: org._id,
      claimantId: claimant.id,
    };
    return { viewer, org, id, claimant };
  }

  test("the handovers' port marks the published entry, and never throws on another", async () => {
    const { viewer, org, id, claimant } = await published();
    await register.handedOver(viewer, kit.state.handover as never);
    const marked = await register.get(org._id, id);
    expect(marked).toMatchObject({
      status: "HANDED_OVER",
      handedOverTo: claimant.id,
    });
    await register.handedOver(viewer, kit.state.handover as never);
    await register.handedOver(viewer, {
      ...kit.state.handover,
      listingId: new ObjectId(),
    } as never);
    expect((await register.get(org._id, id)).status).toBe("HANDED_OVER");
  });

  test("a handover already confirmed only moves the entry, with no new confirm", async () => {
    const { viewer, org, id } = await published();
    (kit.state.handover as { status?: string }).status = "CONFIRMED";
    const done = await register.handOver(
      viewer,
      org._id,
      id,
      kit.state.handover._id.toHexString(),
      "0",
    );
    expect(done.status).toBe("HANDED_OVER");
    expect(kit.state.confirmed).toEqual([]);
  });
});
