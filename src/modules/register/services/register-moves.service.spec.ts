import { beforeEach, describe, expect, test } from "bun:test";
import { mongo } from "@/config/db";
import {
  extra,
  intake,
  type RegisterKit,
  registerKit,
} from "~/register-service";
import { RegisterService } from "./register.service";
import { RegisterEntries } from "./register-entries.service";
import { RegisterMoves } from "./register-moves.service";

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

async function stored() {
  const viewer = await viewerAt(1);
  const org = await orgOf(viewer, "mairie-a");
  const entry = await register.intake(viewer, org._id, intake());
  return { viewer, org, entry };
}

const moves = () =>
  new RegisterMoves(new RegisterEntries(mongo, kit.deps), kit.deps);

describe("move", () => {
  test("writes the status and its event once, on the version read", async () => {
    const { viewer, org, entry } = await stored();
    const move = () =>
      moves().move(viewer, entry, "transfer", "TRANSFERRED", {}, "POLICE");
    expect(await move()).toBe(true);
    expect(await move()).toBe(false);
    const now = await register.get(org._id, entry._id.toHexString());
    expect(now.status).toBe("TRANSFERRED");
    expect(now.events.map((e) => e.type)).toEqual(["RECEIVED", "TRANSFERRED"]);
  });

  test("refuses an operation from a status it does not start from", async () => {
    const { entry } = await stored();
    expect(() => moves().assertFrom(entry, "handOver")).toThrow();
    expect(() => moves().assertFrom(entry, "publish")).not.toThrow();
  });
});

describe("undo", () => {
  test("puts the entry back to PUBLISHED and drops the event", async () => {
    const { viewer, org, entry } = await stored();
    await moves().move(viewer, entry, "transfer", "TRANSFERRED", {
      transferredTo: "POLICE",
    });
    await moves().undo(viewer, entry, "TRANSFERRED");
    const now = await register.get(org._id, entry._id.toHexString());
    expect(now).toMatchObject({ status: "PUBLISHED", transferredTo: null });
    expect(now.events.map((e) => e.type)).toEqual(["RECEIVED"]);
  });
});

describe("finish", () => {
  test("hands the entry over, an entry already handed over being the answer", async () => {
    const { viewer, org, entry } = await stored();
    const published = await register.publish(
      viewer,
      org,
      entry._id.toHexString(),
      extra,
    );
    const claimant = await viewerAt(2);
    const done = await moves().finish(viewer, published, claimant.id);
    expect(done).toMatchObject({
      status: "HANDED_OVER",
      handedOverTo: claimant.id,
    });
    const other = await viewerAt(3);
    const again = await moves().finish(viewer, published, other.id);
    expect(again.handedOverTo).toBe(claimant.id);
  });
});
