import { beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { type AuthApp, authApp } from "~/auth";
import { cameroon } from "~/countries";
import { clearDatabase } from "~/db";
import { signedIn } from "~/fixtures";
import { janusAccess, PLATFORM, viewerOf } from "./access";

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  kit = authApp();
});

describe("janusAccess", () => {
  test("a plain account holds nothing", async () => {
    const { account } = await signedIn(kit);
    const access = janusAccess(kit.auth);
    const viewer = viewerOf(account, cameroon);
    expect(await access.isModerator(viewer)).toBe(false);
    expect(await access.isPlatformAdmin(viewer)).toBe(false);
    expect(await access.isOrgAgent(viewer, new ObjectId())).toBe(false);
    expect(await access.isOrgAdmin(viewer, new ObjectId())).toBe(false);
  });

  test("a platform admin is a moderator, a moderator no admin", async () => {
    const [owner, moderator] = [
      await signedIn(kit, { phone: "+237600000001" }),
      await signedIn(kit, { phone: "+237600000002" }),
    ];
    const grant = (id: string, relation: "admins" | "moderators") =>
      kit.auth.permissions.grant(PLATFORM, relation, { type: "user", id });
    await grant(owner.account.id, "admins");
    await grant(moderator.account.id, "moderators");
    const access = janusAccess(kit.auth);
    expect(
      await access.isPlatformAdmin(viewerOf(owner.account, cameroon)),
    ).toBe(true);
    expect(await access.isModerator(viewerOf(owner.account, cameroon))).toBe(
      true,
    );
    expect(
      await access.isModerator(viewerOf(moderator.account, cameroon)),
    ).toBe(true);
    expect(
      await access.isPlatformAdmin(viewerOf(moderator.account, cameroon)),
    ).toBe(false);
  });

  test("an organisation's relations give nothing in another organisation or on the platform", async () => {
    const { account } = await signedIn(kit);
    const [a, b] = [new ObjectId(), new ObjectId()];
    await kit.auth.permissions.grant(
      { type: "organisation", id: a.toHexString() },
      "admins",
      { type: "user", id: account.id },
    );
    const access = janusAccess(kit.auth);
    const viewer = viewerOf(account, cameroon);
    expect(await access.isOrgAdmin(viewer, a)).toBe(true);
    expect(await access.isOrgAgent(viewer, a)).toBe(true);
    expect(await access.isOrgAgent(viewer, b)).toBe(false);
    expect(await access.isPlatformAdmin(viewer)).toBe(false);
  });
});

describe("janusAccess moderators", () => {
  test("setModerator names and removes, moderators lists, isStaff sees admin and moderator alike", async () => {
    const [owner, person] = [
      await signedIn(kit, { phone: "+237600000001" }),
      await signedIn(kit, { phone: "+237600000002" }),
    ];
    await kit.auth.permissions.grant(PLATFORM, "admins", {
      type: "user",
      id: owner.account.id,
    });
    const access = janusAccess(kit.auth);
    expect(await access.isStaff(viewerOf(person.account, cameroon))).toBe(
      false,
    );
    await access.setModerator(person.account, true);
    await access.setModerator(person.account, true);
    expect(await access.moderators()).toEqual([person.account.id]);
    expect(await access.isModerator(viewerOf(person.account, cameroon))).toBe(
      true,
    );
    expect(await access.isStaff(viewerOf(person.account, cameroon))).toBe(true);
    expect(await access.isStaff(viewerOf(owner.account, cameroon))).toBe(true);
    await access.setModerator(person.account, false);
    await access.setModerator(person.account, false);
    expect(await access.moderators()).toEqual([]);
    expect(await access.isStaff(viewerOf(person.account, cameroon))).toBe(
      false,
    );
  });
});
