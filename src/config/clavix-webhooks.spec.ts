import { beforeEach, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { janusAccess, PLATFORM, viewerOf } from "@/auth/access";
import type { ClavixProfile } from "@/config/clavix";
import { type AuthApp, authApp } from "~/auth";
import { webhookSecret } from "~/clavix";
import { cameroon } from "~/countries";
import { clearDatabase } from "~/db";
import { signedIn } from "~/fixtures";

// Clavix's profile of each sub, as the machine client answers it (null: unknown).
let profiles: Record<string, ClavixProfile | null> = {};
let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  profiles = {};
  kit = authApp({ profileOf: async (sub) => profiles[sub] ?? null });
});

// A delivery as Clavix signs it (Standard Webhooks): v1,HMAC-SHA256 of
// `id.timestamp.body` under the decoded `whsec_` secret.
const deliver = (
  event: Record<string, unknown>,
  options: { secret?: string; id?: string } = {},
) => {
  const body = JSON.stringify(event);
  const id = options.id ?? `msg_${crypto.randomUUID()}`;
  const timestamp = Math.floor(Date.now() / 1000);
  const key = Buffer.from(
    (options.secret ?? webhookSecret).slice("whsec_".length),
    "base64",
  );
  const signature = createHmac("sha256", key)
    .update(`${id}.${timestamp}.${body}`)
    .digest("base64");
  return kit.app.fetch(
    new Request("http://localhost/webhooks/clavix", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "webhook-id": id,
        "webhook-timestamp": String(timestamp),
        "webhook-signature": `v1,${signature}`,
      },
      body,
    }),
  );
};

const event = (type: string, sub: string, at = new Date()) => ({
  type,
  timestamp: at.toISOString(),
  data: { userId: sub, tenantId: "rouvix", userType: "human" },
});

describe("POST /webhooks/clavix", () => {
  test("refuses an unsigned delivery and a wrong secret", async () => {
    const { account } = await signedIn(kit);
    const unsigned = await kit.app.fetch(
      new Request("http://localhost/webhooks/clavix", {
        method: "POST",
        body: JSON.stringify(event("user.disabled", account.id)),
      }),
    );
    expect(unsigned.status).toBe(401);
    const other = `whsec_${Buffer.from("another-secret-another-secret-00").toString("base64")}`;
    const forged = await deliver(event("user.disabled", account.id), {
      secret: other,
    });
    expect(forged.status).toBe(401);
    expect((await kit.auth.accounts.find(account.id))?.disabledAt).toBeNull();
  });

  test("user.disabled disables the account, user.enabled lifts it, moderation's suspension untouched", async () => {
    const { account } = await signedIn(kit);
    const suspended = new Date("2026-11-25T10:00:00.000Z");
    await kit.auth.accounts.update(account, { suspendedAt: suspended });
    const at = new Date(Date.now() - 60_000);
    expect((await deliver(event("user.disabled", account.id, at))).status).toBe(
      200,
    );
    expect(await kit.auth.accounts.find(account.id)).toMatchObject({
      disabledAt: at,
      suspendedAt: suspended,
    });
    expect((await deliver(event("user.enabled", account.id))).status).toBe(200);
    expect(await kit.auth.accounts.find(account.id)).toMatchObject({
      disabledAt: null,
      suspendedAt: suspended,
    });
  });

  test("a stale user.enabled after a newer user.disabled is skipped", async () => {
    const { account } = await signedIn(kit);
    const now = Date.now();
    await deliver(event("user.disabled", account.id, new Date(now)));
    const stale = await deliver(
      event("user.enabled", account.id, new Date(now - 60_000)),
    );
    expect(stale.status).toBe(200);
    expect(
      (await kit.auth.accounts.find(account.id))?.disabledAt,
    ).not.toBeNull();
  });

  test("a repeated delivery is handled once", async () => {
    const { account } = await signedIn(kit);
    const id = "msg_repeat";
    const body = event(
      "user.disabled",
      account.id,
      new Date(Date.now() - 1000),
    );
    expect((await deliver(body, { id })).status).toBe(200);
    await kit.auth.accounts.update(account, { disabledAt: null });
    expect((await deliver(body, { id })).status).toBe(200);
    expect((await kit.auth.accounts.find(account.id))?.disabledAt).toBeNull();
  });

  test("user.deleted erases the row and the platform roles", async () => {
    const { account } = await signedIn(kit);
    const holder = { type: "user", id: account.id } as const;
    await kit.auth.permissions.grant(PLATFORM, "admins", holder);
    expect((await deliver(event("user.deleted", account.id))).status).toBe(200);
    expect(await kit.auth.accounts.find(account.id)).toBeNull();
    expect(
      await janusAccess(kit.auth).isPlatformAdmin(viewerOf(account, cameroon)),
    ).toBe(false);
  });

  test("user.deleted erases the notifications, and a failure is retried", async () => {
    let failures = 1;
    const erased: string[] = [];
    kit = authApp({
      notifications: {
        erase: async (sub) => {
          // The tombstone is already there: nothing new is written meanwhile.
          expect(await kit.auth.accounts.isErased(sub)).toBe(true);
          if (failures-- > 0) throw new Error("database away");
          erased.push(sub);
        },
      },
    });
    const { account } = await signedIn(kit);
    const body = event("user.deleted", account.id);
    const id = "msg_retried";

    expect((await deliver(body, { id })).status).toBe(500);
    expect((await deliver(body, { id })).status).toBe(200);
    expect(erased).toEqual([account.id]);
  });

  test("a sub the app does not hold is answered 200 and changes nothing", async () => {
    const { account } = await signedIn(kit);
    const unknown = crypto.randomUUID();
    for (const type of ["user.disabled", "user.enabled", "user.deleted"]) {
      expect((await deliver(event(type, unknown))).status).toBe(200);
    }
    expect(await kit.auth.accounts.count()).toBe(1);
    expect((await kit.auth.accounts.find(account.id))?.disabledAt).toBeNull();
  });

  test("user.deleted of a sub not seen yet tombstones it", async () => {
    const unknown = crypto.randomUUID();
    expect((await deliver(event("user.deleted", unknown))).status).toBe(200);
    expect(await kit.auth.accounts.isErased(unknown)).toBe(true);
  });

  const profile = (extra: Partial<ClavixProfile> = {}): ClavixProfile => ({
    email: "ada@rouvix.test",
    emailVerified: true,
    name: "Ada Lovelace",
    givenName: "Ada",
    familyName: "Lovelace",
    locale: "en-GB",
    picture: "https://clavix.test/avatars/ada.png",
    ...extra,
  });

  test("the profile events drop the cached identity, so the next read is live", async () => {
    const { account } = await signedIn(kit);
    profiles[account.id] = profile();
    expect(await kit.identity.of(account.id)).toMatchObject({
      name: "Ada Lovelace",
      givenName: "Ada",
      locale: "en",
      pictureUrl: "https://clavix.test/avatars/ada.png",
    });
    profiles[account.id] = profile({ picture: "https://clavix.test/new.png" });
    // Cached for up to 5 minutes until Clavix says it changed.
    expect((await kit.identity.of(account.id)).pictureUrl).toBe(
      "https://clavix.test/avatars/ada.png",
    );
    for (const type of ["user.avatarChanged", "user.profileUpdated"]) {
      profiles[account.id] = profile({
        picture: `https://clavix.test/${type}.png`,
      });
      expect((await deliver(event(type, account.id))).status).toBe(200);
      expect((await kit.identity.of(account.id)).pictureUrl).toBe(
        `https://clavix.test/${type}.png`,
      );
    }
  });

  test("user.avatarRemoved shows no picture and keeps the names", async () => {
    const { account } = await signedIn(kit);
    profiles[account.id] = profile();
    await kit.identity.of(account.id);
    profiles[account.id] = profile({ picture: null });
    expect(
      (await deliver(event("user.avatarRemoved", account.id))).status,
    ).toBe(200);
    expect(await kit.identity.of(account.id)).toMatchObject({
      pictureUrl: null,
      givenName: "Ada",
    });
    // Nothing of the profile is stored on the account.
    const row = await kit.auth.accounts.find(account.id);
    expect(row).not.toHaveProperty("givenName");
    expect(row).not.toHaveProperty("pictureUrl");
  });

  test("a profile event never makes a user.disabled look stale", async () => {
    const { account } = await signedIn(kit);
    profiles[account.id] = profile();
    await deliver(
      event("user.disabled", account.id, new Date(Date.now() - 1000)),
    );
    await deliver(event("user.profileUpdated", account.id, new Date(0)));
    expect(
      (await kit.auth.accounts.find(account.id))?.disabledAt,
    ).not.toBeNull();
  });
});
