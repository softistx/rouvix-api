import { beforeEach, describe, expect, test } from "bun:test";
import { viewerOf } from "@/auth/access";
import { type AuthApp, authApp } from "~/auth";
import { cameroon } from "~/countries";
import { clearDatabase } from "~/db";
import { fakeE164, fakeEmail, signedIn } from "~/fixtures";
import { refusal } from "~/refusals";
import { AccountsService } from "./accounts.service";

let kit: AuthApp;
let accounts: AccountsService;

beforeEach(async () => {
  await clearDatabase();
  kit = authApp();
  accounts = new AccountsService(kit.auth, cameroon);
});

describe("ensurePlatformAdmin", () => {
  test("makes the account and its role, and a second run changes nothing", async () => {
    const sub = crypto.randomUUID();
    const first = await accounts.ensurePlatformAdmin({
      sub,
      email: "owner@rouvix.test",
      phone: fakeE164(1),
    });
    expect(first.created).toBe(true);
    expect(first.account).toMatchObject({
      email: "owner@rouvix.test",
      contactPhone: fakeE164(1),
      countryCode: "CM",
      suspendedAt: null,
    });
    const again = await accounts.ensurePlatformAdmin({
      sub,
      email: "owner@rouvix.test",
      phone: fakeE164(1),
    });
    expect(again.created).toBe(false);
    expect(again.account.id).toBe(first.account.id);
    expect(await kit.auth.accounts.count()).toBe(1);
  });

  test("takes the role of an account that already exists", async () => {
    const { account } = await signedIn(kit, { phone: fakeE164(2) });
    await accounts.ensurePlatformAdmin({
      sub: account.id,
      email: fakeEmail(fakeE164(2)),
    });
    expect(await accounts.roles(viewerOf(account, cameroon))).toEqual([
      "USER",
      "MODERATOR",
      "PLATFORM_ADMIN",
    ]);
  });

  test("a number of an unserved country needs --country, else is refused", async () => {
    const error = await refusal(
      accounts.ensurePlatformAdmin({
        sub: crypto.randomUUID(),
        email: "fr@rouvix.test",
        phone: "+33600000078",
      }),
    );
    expect(error.extensions["code"]).toBe("accounts.errors.unknown-country");
    const made = await accounts.ensurePlatformAdmin({
      sub: crypto.randomUUID(),
      email: "fr@rouvix.test",
      phone: "+33600000078",
      countryCode: "FR",
    });
    expect(made.account.countryCode).toBe("FR");
  });
});

describe("roles", () => {
  test("a plain account is a USER only", async () => {
    const { account } = await signedIn(kit);
    expect(await accounts.roles(viewerOf(account, cameroon))).toEqual(["USER"]);
  });

  test("a moderator the platform admin named is a MODERATOR, not a PLATFORM_ADMIN", async () => {
    const { account } = await signedIn(kit);
    await kit.auth.permissions.grant(
      { type: "platform", id: "main" },
      "moderators",
      { type: "user", id: account.id },
    );
    expect(await accounts.roles(viewerOf(account, cameroon))).toEqual([
      "USER",
      "MODERATOR",
    ]);
  });
});

describe("setSuspended", () => {
  test("mirrors the suspension on the janus account and lifts it; an unknown id changes nothing", async () => {
    const { account } = await signedIn(kit, { phone: fakeE164(2) });
    const at = new Date("2026-12-01T10:00:00Z");
    await accounts.setSuspended(account.id, at);
    expect((await accounts.find(account.id))?.suspendedAt).toEqual(at);
    await accounts.setSuspended(account.id, null);
    expect((await accounts.find(account.id))?.suspendedAt).toBeNull();
    await accounts.setSuspended("no-such-account", at);
    expect(await accounts.find("no-such-account")).toBeNull();
  });
});

describe("lookupMany", () => {
  test("answers each id at its place, null for an unknown one", async () => {
    const { account } = await signedIn(kit, { phone: fakeE164(3) });
    const found = await accounts.lookupMany([crypto.randomUUID(), account.id]);
    expect(found.map((one) => one?.id ?? null)).toEqual([null, account.id]);
  });
});

describe("setFinderBadge", () => {
  test("writes the badge and takes it back", async () => {
    const { account } = await signedIn(kit, { phone: fakeE164(3) });
    await accounts.setFinderBadge(account.id, true);
    expect((await accounts.find(account.id))?.finderBadge).toBe(true);
    await accounts.setFinderBadge(account.id, false);
    expect((await accounts.find(account.id))?.finderBadge).toBe(false);
  });

  test("an unknown account makes no row", async () => {
    await accounts.setFinderBadge(crypto.randomUUID(), true);
    expect(await kit.auth.accounts.count()).toBe(0);
  });
});
