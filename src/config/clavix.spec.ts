import { beforeEach, describe, expect, test } from "bun:test";
import type { ClavixPrincipal } from "@softistx/alxia-clavix";
import { AccountEventsService } from "@/modules/accounts";
import { type AuthApp, authApp } from "~/auth";
import { mintToken } from "~/clavix";
import { clearDatabase } from "~/db";
import { signedIn } from "~/fixtures";
import { clavixViewerOf } from "./clavix";

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  kit = authApp();
});

const principal = (sub: string, claims: Record<string, unknown>) =>
  ({
    subject: sub,
    issuer: "https://issuer.test",
    scopes: [],
    claims: { exp: Math.floor(Date.now() / 1000) + 600, ...claims },
  }) as unknown as ClavixPrincipal;

const VIEWER = `query ViewerQuery { viewer { account { id } sessionExpiresAt } }`;

describe("clavixViewerOf", () => {
  test("makes the row of an unknown sub from the claims, once", async () => {
    const read = clavixViewerOf(kit.auth);
    const sub = crypto.randomUUID();
    const viewer = await read(
      principal(sub, {
        email: "New@Rouvix.test",
        name: "New One",
        locale: "en-GB",
        email_verified: true,
      }),
    );
    expect(viewer).toMatchObject({
      id: sub,
      email: "new@rouvix.test",
      emailVerified: true,
      locale: "en",
      trustScore: 50,
    });
    await read(principal(sub, { email: "new@rouvix.test" }));
    expect(await kit.auth.accounts.count()).toBe(1);
  });

  test("a changed address follows the token and never reads as verified under the old one", async () => {
    const read = clavixViewerOf(kit.auth);
    const sub = crypto.randomUUID();
    await read(
      principal(sub, { email: "a@rouvix.test", email_verified: false }),
    );
    const moved = await read(
      principal(sub, { email: "B@rouvix.test", email_verified: true }),
    );
    expect(moved).toMatchObject({
      email: "b@rouvix.test",
      emailVerified: true,
    });
    expect((await kit.auth.accounts.find(sub))?.email).toBe("b@rouvix.test");
  });

  test("an unknown sub with no email claim is refused", async () => {
    expect(
      await clavixViewerOf(kit.auth)(principal(crypto.randomUUID(), {})),
    ).toBeNull();
    expect(await kit.auth.accounts.count()).toBe(0);
  });

  test("email_verified is the token's, and the row remembers the last one", async () => {
    const { account } = await signedIn(kit);
    const read = clavixViewerOf(kit.auth);
    const unverified = await read(
      principal(account.id, { email: account.email, email_verified: false }),
    );
    expect(unverified?.emailVerified).toBe(false);
    expect((await kit.auth.accounts.find(account.id))?.emailVerified).toBe(
      false,
    );
    const verified = await read(
      principal(account.id, { email: account.email, email_verified: true }),
    );
    expect(verified?.emailVerified).toBe(true);
    expect((await kit.auth.accounts.find(account.id))?.emailVerified).toBe(
      true,
    );
  });

  test("a disabled account is a suspended viewer", async () => {
    const { account } = await signedIn(kit);
    const at = new Date("2026-12-01T00:00:00Z");
    await kit.auth.accounts.update(account, { disabledAt: at });
    const viewer = await clavixViewerOf(kit.auth)(
      principal(account.id, { email: account.email }),
    );
    expect(viewer?.suspendedAt).toEqual(at);
  });
});

describe("the /graphql route", () => {
  const ask = (token?: string) => kit.client(token).query(VIEWER as never);

  test("anonymous is a null viewer", async () => {
    const result = await kit.client().query(VIEWER as never);
    expect(result.data).toEqual({ viewer: null });
  });

  test("a minted token resolves its account, with the token's expiry", async () => {
    const { account, token } = await signedIn(kit);
    const result = (await ask(token)) as {
      data?: { viewer: { account: { id: string }; sessionExpiresAt: string } };
    };
    expect(result.data?.viewer.account.id).toBe(account.id);
    expect(result.data?.viewer.sessionExpiresAt).toBeTruthy();
  });

  test("a wrong audience and an expired token are refused with 401", async () => {
    const { account } = await signedIn(kit);
    for (const extra of [
      { audience: "https://elsewhere.test/" },
      { expiresIn: -60 },
    ]) {
      const token = await mintToken({
        sub: account.id,
        email: account.email,
        ...extra,
      });
      const response = await kit.app.fetch(
        new Request("http://localhost/graphql", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${token}`,
            "x-rouvix-client": "spec",
          },
          body: JSON.stringify({ query: VIEWER }),
        }),
      );
      expect(response.status).toBe(401);
    }
  });

  test("deleted, then the same token gets 401 and no row", async () => {
    const { account } = await signedIn(kit);
    const read = clavixViewerOf(kit.auth);
    await new AccountEventsService(kit.auth).erase(account.id);
    const again = await read(principal(account.id, { email: account.email }));
    expect(again).toBeNull();
    expect(await kit.auth.accounts.find(account.id)).toBeNull();
    expect(await kit.auth.accounts.count()).toBe(0);
  });

  test("an absent email_verified keeps the stored proof, unless the address moved", async () => {
    const { account } = await signedIn(kit);
    const read = clavixViewerOf(kit.auth);
    await read(
      principal(account.id, { email: account.email, email_verified: true }),
    );
    const kept = await read(principal(account.id, { email: account.email }));
    expect(kept?.emailVerified).toBe(true);
    const moved = await read(
      principal(account.id, { email: "moved@rouvix.test" }),
    );
    expect(moved?.emailVerified).toBe(false);
  });
});
