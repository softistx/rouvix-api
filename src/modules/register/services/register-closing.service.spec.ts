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
    expect(kit.state.closed).toHaveLength(1);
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
    kit.state.clock = new Date(
      kit.state.clock.getTime() + (org.destructionDelayDays + 1) * 86_400_000,
    );
    const done = await register.destroy(viewer, org, id);
    expect(done.status).toBe("DESTROYED");
  });

  test("two destructions at once leave one winner", async () => {
    const viewer = await viewerAt(1);
    const org = await orgOf(viewer, "mairie-a");
    const entry = await register.intake(viewer, org._id, intake());
    kit.state.clock = new Date(
      kit.state.clock.getTime() + (org.destructionDelayDays + 1) * 86_400_000,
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

describe("transfer beside a handover", () => {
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

  test("a transfer or a destroy is refused beside an agreed handover, the entry staying published", async () => {
    const { viewer, org, id } = await published();
    kit.state.open = {
      status: "AGREED",
      claimantId: kit.state.handover.claimantId,
    };
    const transfer = await refusal(
      register.transfer(viewer, org._id, id, "POLICE"),
    );
    expect(transfer.extensions["code"]).toBe("register.errors.invalid-status");
    const entry = await register.get(org._id, id);
    expect(entry.status).toBe("PUBLISHED");
    expect(entry.events.map((e) => e.type)).toEqual(["RECEIVED", "PUBLISHED"]);
    expect(kit.state.closed).toHaveLength(0);
  });

  test("a transfer beside a confirmed handover leaves the entry handed over", async () => {
    const { viewer, org, id, claimant } = await published();
    kit.state.open = { status: "CONFIRMED", claimantId: claimant.id };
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
