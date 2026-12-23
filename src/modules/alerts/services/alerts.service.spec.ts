import { beforeEach, describe, expect, test } from "bun:test";
import { viewerOf } from "@/auth/access";
import { mongo } from "@/config/db";
import { type AuthApp, authApp } from "~/auth";
import { cameroon } from "~/countries";
import { clearDatabase, resetConfig } from "~/db";
import { fakeE164, signedIn } from "~/fixtures";
import { issuesOf, refusal } from "~/refusals";
import { AlertsService } from "./alerts.service";

let kit: AuthApp;
let alerts: AlertsService;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
  alerts = new AlertsService(mongo, kit.vault);
});

const account = async (n = 1) =>
  viewerOf((await signedIn(kit, { phone: fakeE164(n) })).account, cameroon);

const document = {
  kind: "MY_DOCUMENT",
  documentType: "CNI",
  holderName: "Jean Essai",
  idNumberLast4: "1234",
} as const;

describe("create", () => {
  test("a search alert keeps no hash of a name or an ending given with it", async () => {
    const me = await account();
    const saved = await alerts.create(me, {
      ...document,
      kind: "SEARCH",
      filter: { text: "sac" },
    });
    expect(saved).toMatchObject({
      documentType: null,
      holderHash: null,
      last4Hash: null,
      last4Sealed: null,
    });
  });
});

describe("update", () => {
  test("a name and an ending left out stay, null drops one, a value replaces it", async () => {
    const me = await account();
    const saved = await alerts.create(me, document);
    const id = saved._id.toHexString();
    const kept = await alerts.update(me, id, { documentType: "CNI" });
    expect(kept).toMatchObject({
      holderHash: saved.holderHash,
      last4Hash: saved.last4Hash,
      last4Sealed: saved.last4Sealed,
    });
    const dropped = await alerts.update(me, id, {
      documentType: "CNI",
      holderName: null,
      idNumberLast4: "5678",
    });
    expect(dropped.holderHash).toBeNull();
    expect(dropped.last4Hash).not.toBe(saved.last4Hash);
    expect(dropped.last4Hash).not.toBeNull();
  });

  test("hashes a new value with the alert's own country, not the viewer's", async () => {
    const me = await account();
    const saved = await alerts.create(me, document);
    const moved = await alerts.update(
      { ...me, countryCode: "SN" },
      saved._id.toHexString(),
      { documentType: "CNI", holderName: "Jean Essai" },
    );
    expect(moved.countryCode).toBe("CM");
    expect(moved.holderHash).toBe(saved.holderHash);
  });

  test("checks the resulting alert and changes nothing on a refusal", async () => {
    const me = await account();
    const saved = await alerts.create(me, document);
    const id = saved._id.toHexString();
    const refused = alerts.update(me, id, {
      documentType: "CNI",
      holderName: null,
      idNumberLast4: null,
    });
    expect(await issuesOf(refused)).toMatchObject([
      { path: "input.holderName" },
    ]);
    const stored = await mongo.db.savedAlerts.findById(saved._id);
    expect(stored?.holderHash).toBe(saved.holderHash);
  });

  test("another account's alert, an unknown one and a malformed id are not found", async () => {
    const me = await account();
    const saved = await alerts.create(me, document);
    const other = await account(2);
    for (const [viewer, id] of [
      [other, saved._id.toHexString()],
      [me, "0123456789abcdef01234567"],
      [me, "nope"],
    ] as const) {
      const error = await refusal(
        alerts.update(viewer, id, { documentType: "CNI" }),
      );
      expect(error.extensions["code"]).toBe("alerts.errors.alert-not-found");
    }
  });
});
