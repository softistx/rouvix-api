import { beforeEach, describe, expect, test } from "bun:test";
import type { ClavixPrincipal } from "@softistx/alxia-clavix";
import { AccountEventsService } from "@/modules/accounts";
import { type AuthApp, authApp } from "~/auth";
import { mintToken } from "~/clavix";
import { cameroon } from "~/countries";
import { clearDatabase } from "~/db";
import { signedIn } from "~/fixtures";
import { type ClavixProfile, clavixViewerOf, type ProfileOf } from "./clavix";

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  kit = authApp();
  clock = 0;
});

// Clavix's profile of each sub, as the machine client answers it; the calls are counted.
const clavix = (profiles: Record<string, ClavixProfile | Error> = {}) => {
  const calls: string[] = [];
  const profileOf: ProfileOf = async (sub) => {
    calls.push(sub);
    const profile = profiles[sub];
    if (profile instanceof Error) throw profile;
    return profile ?? null;
  };
  return { calls, profiles, profileOf };
};
let clock = 0;
const viewerOf = (profileOf: ProfileOf) =>
  clavixViewerOf(kit.auth, {
    profileOf,
    countries: cameroon,
    now: () => clock,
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
    const read = viewerOf(clavix().profileOf);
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

  test("stores no name, names or picture: the identity is read live", async () => {
    const sub = crypto.randomUUID();
    await viewerOf(clavix().profileOf)(
      principal(sub, {
        email: "p@rouvix.test",
        name: "Pat Doe",
        given_name: "Pat",
        family_name: "Doe",
        picture: "https://clavix.test/p.png",
      }),
    );
    const row = await kit.auth.accounts.find(sub);
    expect(row).toMatchObject({ email: "p@rouvix.test" });
    for (const field of ["name", "givenName", "familyName", "pictureUrl"]) {
      expect(row).not.toHaveProperty(field);
    }
  });

  test("the refresh of a known sub copies no name, names or picture", async () => {
    const { account } = await signedIn(kit);
    const { profileOf } = clavix({
      [account.id]: {
        email: account.email,
        emailVerified: true,
        name: "Renamed",
        givenName: "Re",
        familyName: "Named",
        picture: "https://clavix.test/r.png",
      },
    });
    await viewerOf(profileOf)(principal(account.id, {}));
    const row = await kit.auth.accounts.find(account.id);
    for (const field of ["name", "givenName", "familyName", "pictureUrl"]) {
      expect(row).not.toHaveProperty(field);
    }
  });

  test("a changed address follows the token and never reads as verified under the old one", async () => {
    const read = viewerOf(clavix().profileOf);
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

  test("an unknown sub with no claims opens the row from the Clavix profile", async () => {
    const sub = crypto.randomUUID();
    const { profileOf, calls } = clavix({
      [sub]: { email: "Ada@Rouvix.test", emailVerified: true, name: "Ada" },
    });
    const read = viewerOf(profileOf);
    const viewer = await read(principal(sub, {}));
    expect(viewer).toMatchObject({
      id: sub,
      email: "ada@rouvix.test",
      emailVerified: true,
    });
    expect((await kit.auth.accounts.find(sub))?.emailVerified).toBe(true);
    await read(principal(sub, {}));
    expect(calls).toEqual([sub]);
    expect(await kit.auth.accounts.count()).toBe(1);
  });

  test("an unknown sub Clavix does not know, or with no address, is refused", async () => {
    const empty = crypto.randomUUID();
    const { profileOf } = clavix({
      [empty]: { email: "", emailVerified: false, name: null },
    });
    const read = viewerOf(profileOf);
    expect(await read(principal(crypto.randomUUID(), {}))).toBeNull();
    expect(await read(principal(empty, {}))).toBeNull();
    expect(await kit.auth.accounts.count()).toBe(0);
  });

  test("an unreachable Clavix throws and makes no row", async () => {
    const sub = crypto.randomUUID();
    const { profileOf } = clavix({ [sub]: new Error("unreachable") });
    await expect(viewerOf(profileOf)(principal(sub, {}))).rejects.toThrow(
      "unreachable",
    );
    expect(await kit.auth.accounts.count()).toBe(0);
  });

  test("an erased sub is never looked up", async () => {
    const { account } = await signedIn(kit);
    await new AccountEventsService(kit.auth).erase(account.id);
    const { profileOf, calls } = clavix({
      [account.id]: { email: account.email, emailVerified: true, name: null },
    });
    expect(await viewerOf(profileOf)(principal(account.id, {}))).toBeNull();
    expect(calls).toEqual([]);
    expect(await kit.auth.accounts.count()).toBe(0);
  });

  test("a sub erased while its row is being made gets no row and no viewer", async () => {
    const sub = crypto.randomUUID();
    const events = new AccountEventsService(kit.auth);
    // The deletion lands after the first tombstone check, before the upsert.
    const read = viewerOf(async () => {
      await events.erase(sub);
      return { email: "late@rouvix.test", emailVerified: true, name: null };
    });
    expect(await read(principal(sub, {}))).toBeNull();
    expect(await kit.auth.accounts.find(sub)).toBeNull();
  });

  test("a known sub is refreshed from the profile at most once a minute", async () => {
    const { account } = await signedIn(kit);
    await kit.auth.accounts.update(account, { emailVerified: false });
    const { profileOf, calls } = clavix({
      [account.id]: { email: account.email, emailVerified: true, name: null },
    });
    const read = viewerOf(profileOf);
    const first = await read(principal(account.id, {}));
    expect(first?.emailVerified).toBe(true);
    expect((await kit.auth.accounts.find(account.id))?.emailVerified).toBe(
      true,
    );
    await read(principal(account.id, {}));
    expect(calls).toHaveLength(1);
    clock += 61_000;
    await read(principal(account.id, {}));
    expect(calls).toHaveLength(2);
  });

  test("a refreshed address replaces the stored one with its proof", async () => {
    const { account } = await signedIn(kit);
    const { profileOf } = clavix({
      [account.id]: {
        email: "New@Rouvix.test",
        emailVerified: false,
        name: null,
      },
    });
    const viewer = await viewerOf(profileOf)(principal(account.id, {}));
    expect(viewer).toMatchObject({
      email: "new@rouvix.test",
      emailVerified: false,
    });
  });

  test("a failed refresh keeps the row and the request goes through", async () => {
    const { account } = await signedIn(kit);
    const { profileOf, calls } = clavix({
      [account.id]: new Error("unreachable"),
    });
    const log = console.error;
    console.error = () => {};
    try {
      const viewer = await viewerOf(profileOf)(principal(account.id, {}));
      expect(viewer).toMatchObject({ id: account.id, email: account.email });
    } finally {
      console.error = log;
    }
    expect(calls).toHaveLength(1);
    expect((await kit.auth.accounts.find(account.id))?.email).toBe(
      account.email,
    );
  });

  test("email_verified is the token's, and the row remembers the last one", async () => {
    const { account } = await signedIn(kit);
    const read = viewerOf(clavix().profileOf);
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
    const viewer = await viewerOf(clavix().profileOf)(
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
    const read = viewerOf(clavix().profileOf);
    await new AccountEventsService(kit.auth).erase(account.id);
    const again = await read(principal(account.id, { email: account.email }));
    expect(again).toBeNull();
    expect(await kit.auth.accounts.find(account.id)).toBeNull();
    expect(await kit.auth.accounts.count()).toBe(0);
  });

  test("an absent email_verified keeps the stored proof, unless the address moved", async () => {
    const { account } = await signedIn(kit);
    const read = viewerOf(clavix().profileOf);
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
