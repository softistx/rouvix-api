import { beforeEach, describe, expect, test } from "bun:test";
import { viewerOf } from "@/auth/access";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase } from "~/db";
import { signedIn } from "~/fixtures";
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
