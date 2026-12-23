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
      (await register.list(orgB, { first: 10, after: null })).totalCount,
    ).toBe(0);
  });
});
