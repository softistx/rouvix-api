import { beforeEach, describe, expect, test } from "bun:test";
import { viewerOf } from "@/auth/access";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase } from "~/db";
import { signedIn } from "~/fixtures";
import { refusal } from "~/refusals";
import { ProfileService } from "./profile.service";

let kit: AuthApp;
let profile: ProfileService;
beforeEach(async () => {
  await clearDatabase();
  kit = authApp();
  profile = new ProfileService(kit.auth);
});

describe("update", () => {
  test("writes the name, trimmed, and the language, and answers the account", async () => {
    const { account } = await signedIn(kit, { name: "Old" });
    const viewer = viewerOf(account);
    const updated = await profile.update(viewer, {
      displayName: "  Aïcha ",
      locale: "EN",
    });
    expect(updated).toMatchObject({
      id: account.id,
      name: "Aïcha",
      locale: "en",
    });
    expect(await kit.auth.accounts.find(account.id)).toMatchObject({
      name: "Aïcha",
      locale: "en",
    });
  });

  test("a field left out, null or blank stays as it is", async () => {
    const { account } = await signedIn(kit, { name: "Aïcha" });
    const viewer = viewerOf(account);
    await profile.update(viewer, { displayName: null, locale: null });
    await profile.update(viewer, { displayName: "   " });
    await profile.update(viewer, {});
    expect(await kit.auth.accounts.find(account.id)).toMatchObject({
      name: "Aïcha",
      locale: "fr",
      version: account.version,
    });
  });

  test("sets the contact phone as E.164, not unique, and leaves the janus phone alone", async () => {
    const { account } = await signedIn(kit, { phone: "+237600000041" });
    const updated = await profile.update(viewerOf(account), {
      phone: "+237 6 00 00 00 42",
    });
    expect(updated.phone).toBe("+237600000042");
    const stored = await kit.auth.accounts.find(account.id);
    expect(stored).toMatchObject({
      phone: "+237600000041",
      contactPhone: "+237600000042",
    });
    const other = await signedIn(kit, { phone: "+237600000043" });
    const same = await profile.update(viewerOf(other.account), {
      phone: "+237600000042",
    });
    expect(same.phone).toBe("+237600000042");
  });

  test("a phone that is no number, or of an unserved country, is refused", async () => {
    const { account } = await signedIn(kit);
    const viewer = viewerOf(account);
    const bad = await refusal(profile.update(viewer, { phone: "12 34" }));
    expect(bad.extensions["code"]).toBe("accounts.errors.invalid-phone");
    const abroad = await refusal(
      profile.update(viewer, { phone: "+999600000001" }),
    );
    expect(abroad.extensions["code"]).toBe("accounts.errors.unknown-country");
  });

  test("keeps the session's end the viewer had", async () => {
    const { account } = await signedIn(kit);
    const sessionExpiresAt = new Date(kit.clock.now().getTime() + 1000);
    const updated = await profile.update(
      { ...viewerOf(account), sessionExpiresAt },
      { displayName: "A" },
    );
    expect(updated.sessionExpiresAt).toEqual(sessionExpiresAt);
  });

  test("an account janus no longer holds is unauthenticated", async () => {
    const { account } = await signedIn(kit);
    await kit.auth.accounts.delete(account.id);
    await expect(profile.update(viewerOf(account), {})).rejects.toMatchObject({
      extensions: { code: "auth.errors.unauthenticated" },
    });
  });
});
