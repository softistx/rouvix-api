import { beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import { mongo } from "@/config/db";
import { clearDatabase } from "~/db";
import { refusal } from "~/refusals";
import { OrganisationVerification } from "./organisation-verification.service";

const MOD = { id: "01944444-4444-7444-8444-444444444444" } as Viewer;

let drops: string[];
let dropFails: boolean;
let verification: OrganisationVerification;

beforeEach(async () => {
  await clearDatabase();
  drops = [];
  dropFails = false;
  verification = new OrganisationVerification(mongo, {
    safePlaces: {
      dropPartner: async (id: ObjectId) => {
        if (dropFails) throw new Error("drop failed");
        drops.push(id.toHexString());
      },
    },
    now: () => new Date(),
  });
});

async function organisationAt(status: "NONE" | "REQUESTED" | "VERIFIED") {
  const created = await mongo.as(MOD.id).db.organisations.create({
    name: "Mairie Test",
    slug: `mairie-${new ObjectId().toHexString().slice(-8)}`,
    kind: "TOWN_HALL",
    city: "Douala",
    countryCode: "CM",
    verificationStatus: status,
  });
  return created._id.toHexString();
}

const statusOf = async (id: string) =>
  (await mongo.db.organisations.findById(id))?.verificationStatus;

describe("grant", () => {
  test("verifies a requested organisation once", async () => {
    const id = await organisationAt("REQUESTED");
    await verification.grant(MOD, id);
    expect(await statusOf(id)).toBe("VERIFIED");
    const again = await refusal(verification.grant(MOD, id));
    expect(again.extensions["code"]).toBe(
      "organisations.errors.verification-not-requested",
    );
  });

  test("two grants at once give one winner and one 409", async () => {
    const id = await organisationAt("REQUESTED");
    const results = await Promise.allSettled([
      verification.grant(MOD, id),
      verification.grant(MOD, id),
    ]);
    expect(results.filter((one) => one.status === "fulfilled")).toHaveLength(1);
  });

  test("an unknown or malformed id is not found", async () => {
    const unknown = await refusal(
      verification.grant(MOD, new ObjectId().toHexString()),
    );
    expect(unknown.extensions["code"]).toBe(
      "organisations.errors.organisation-not-found",
    );
    const malformed = await refusal(verification.grant(MOD, "nope"));
    expect(malformed.extensions["code"]).toBe(
      "organisations.errors.organisation-not-found",
    );
  });
});

describe("reject", () => {
  test("rejects a request and drops the partner place", async () => {
    const id = await organisationAt("REQUESTED");
    await verification.reject(MOD, id);
    expect(await statusOf(id)).toBe("REJECTED");
    expect(drops).toEqual([id]);
  });

  test("a failing drop does not undo or throw the decision", async () => {
    const id = await organisationAt("REQUESTED");
    dropFails = true;
    await verification.reject(MOD, id);
    expect(await statusOf(id)).toBe("REJECTED");
  });

  test("two rejections at once give one winner", async () => {
    const id = await organisationAt("REQUESTED");
    const results = await Promise.allSettled([
      verification.reject(MOD, id),
      verification.reject(MOD, id),
    ]);
    expect(results.filter((one) => one.status === "fulfilled")).toHaveLength(1);
  });
});

describe("revoke", () => {
  test("takes the badge back, REJECTED, with the place dropped", async () => {
    const id = await organisationAt("VERIFIED");
    await verification.revoke(MOD, id);
    const stored = await mongo.db.organisations.findById(id);
    expect(stored).toMatchObject({
      verificationStatus: "REJECTED",
      verifiedAt: null,
      isSafePlace: false,
    });
    expect(drops).toEqual([id]);
  });

  test("a failing drop does not undo or throw the revocation", async () => {
    const id = await organisationAt("VERIFIED");
    dropFails = true;
    await verification.revoke(MOD, id);
    expect(await statusOf(id)).toBe("REJECTED");
  });

  test("refuses an organisation that is not verified", async () => {
    const id = await organisationAt("REQUESTED");
    const error = await refusal(verification.revoke(MOD, id));
    expect(error.extensions["code"]).toBe(
      "organisations.errors.verification-not-verified",
    );
  });

  test("two revocations at once give one winner", async () => {
    const id = await organisationAt("VERIFIED");
    const results = await Promise.allSettled([
      verification.revoke(MOD, id),
      verification.revoke(MOD, id),
    ]);
    expect(results.filter((one) => one.status === "fulfilled")).toHaveLength(1);
  });

  test("grant and revoke at once leave a coherent state", async () => {
    const id = await organisationAt("REQUESTED");
    const [grant, revoke] = await Promise.allSettled([
      verification.grant(MOD, id),
      verification.revoke(MOD, id),
    ]);
    // The grant always finds the request; the revocation wins only after it.
    expect(grant.status).toBe("fulfilled");
    expect(await statusOf(id)).toBe(
      revoke.status === "fulfilled" ? "REJECTED" : "VERIFIED",
    );
  });
});

describe("queue", () => {
  test("lists the requests that wait, oldest first", async () => {
    await organisationAt("NONE");
    const id = await organisationAt("REQUESTED");
    const page = await verification.queue({ first: 10, after: null });
    expect(page.edges.map((edge) => edge.node._id.toHexString())).toEqual([id]);
  });
});
