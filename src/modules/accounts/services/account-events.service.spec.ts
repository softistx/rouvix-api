import { beforeEach, describe, expect, test } from "bun:test";
import { janusAccess, PLATFORM, viewerOf } from "@/auth/access";
import { type AuthApp, authApp } from "~/auth";
import { cameroon } from "~/countries";
import { clearDatabase } from "~/db";
import { signedIn } from "~/fixtures";
import { AccountEventsService } from "./account-events.service";

let kit: AuthApp;
let events: AccountEventsService;
beforeEach(async () => {
  await clearDatabase();
  kit = authApp();
  events = new AccountEventsService(kit.auth);
});

describe("AccountEventsService", () => {
  test("disable sets disabledAt and enable lifts only that", async () => {
    const { account } = await signedIn(kit);
    const suspended = new Date("2026-11-25T10:00:00Z");
    await kit.auth.accounts.update(account, { suspendedAt: suspended });
    const at = new Date("2026-12-02T10:00:00Z");
    await events.disable(account.id, at);
    expect(await kit.auth.accounts.find(account.id)).toMatchObject({
      disabledAt: at,
      suspendedAt: suspended,
    });
    await events.enable(account.id);
    expect(await kit.auth.accounts.find(account.id)).toMatchObject({
      disabledAt: null,
      suspendedAt: suspended,
    });
  });

  test("erase drops the row and the platform roles, twice without harm", async () => {
    const { account } = await signedIn(kit);
    await kit.auth.permissions.grant(PLATFORM, "admins", {
      type: "user",
      id: account.id,
    });
    await events.erase(account.id);
    await events.erase(account.id);
    expect(await kit.auth.accounts.find(account.id)).toBeNull();
    expect(
      await janusAccess(kit.auth).isPlatformAdmin(viewerOf(account, cameroon)),
    ).toBe(false);
  });

  test("erase tombstones the sub and revokes the organisation roles", async () => {
    const { account } = await signedIn(kit);
    const holder = { type: "user", id: account.id } as const;
    const org = { type: "organisation", id: crypto.randomUUID() } as const;
    const other = { type: "organisation", id: crypto.randomUUID() } as const;
    await kit.auth.permissions.grant(org, "admins", holder);
    await kit.auth.permissions.grant(other, "agents", holder);
    await events.erase(account.id);
    expect(await kit.auth.accounts.isErased(account.id)).toBe(true);
    for (const target of [org, other]) {
      expect(await kit.auth.permissions.can(holder, "work", target)).toBe(
        false,
      );
    }
  });
});
