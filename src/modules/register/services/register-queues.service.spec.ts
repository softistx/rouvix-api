import { beforeEach, describe, expect, test } from "bun:test";
import type { ObjectId } from "mongodb";
import { mongo } from "@/config/db";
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

describe("list", () => {
  test("newest first, one status when given", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    await register.intake(viewer, org._id, intake("Objet A"));
    const two = await register.intake(viewer, org._id, intake("Objet B"));
    await register.transfer(viewer, org._id, two._id.toHexString(), "POLICE");
    const all = await register.list(org, { first: 10, after: null });
    expect(all.edges.map((e) => e.node.number)).toEqual([2, 1]);
    const stored = await register.list(
      org,
      { first: 10, after: null },
      { status: "STORED" },
    );
    expect(stored.totalCount).toBe(1);
  });
});

async function published() {
  const viewer = await viewerAt(1);
  const org = await orgOf(viewer, "mairie-a");
  const entry = await register.intake(viewer, org._id, intake());
  const id = entry._id.toHexString();
  const done = await register.publish(viewer, org, id, extra);
  return { viewer, org, entry: done };
}

describe("queues", () => {
  test("counts the waiting claims and the entries they wait on, and those due", async () => {
    const { viewer, org, entry } = await published();
    await register.intake(viewer, org._id, intake("Clés"));
    const listingId = entry.listingId as ObjectId;
    kit.state.claimable = [listingId];
    kit.state.waiting = [listingId];
    kit.state.waitingCount = 2;
    expect(await register.queues(org)).toEqual({
      waitingClaimCount: 2,
      entriesWithWaitingClaimCount: 1,
      entriesDueForDestructionCount: 0,
    });
    const listed = await register.list(
      org,
      { first: 10, after: null },
      { queue: "WAITING_CLAIM" },
    );
    expect(listed.edges.map((e) => e.node.number)).toEqual([1]);
    kit.state.clock = new Date(
      kit.state.clock.getTime() + (org.destructionDelayDays + 1) * 86_400_000,
    );
    expect((await register.queues(org)).entriesDueForDestructionCount).toBe(2);
    const due = await register.list(
      org,
      { first: 10, after: null },
      { queue: "DUE_FOR_DESTRUCTION" },
    );
    expect(due.totalCount).toBe(2);
  });
});

describe("pendingHandover", () => {
  test("is the agreed handover of a published entry, with the claimant's name", async () => {
    const { entry } = await published();
    expect(await register.pendingHandover(entry)).toBeNull();
    kit.state.agreed = { claimantId: "claimant-1" };
    expect(await register.pendingHandover(entry)).toMatchObject({
      handover: { claimantId: "claimant-1" },
      claimant: { name: "claimant-1" },
    });
  });

  test("is null for an entry that is not published", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const stored = await register.intake(viewer, org._id, intake());
    kit.state.agreed = { claimantId: "claimant-1" };
    expect(await register.pendingHandover(stored)).toBeNull();
  });
});
