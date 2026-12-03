import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { PLATFORM } from "@/auth/access";
import { mongo } from "@/config/db";
import { maskPhone } from "@/shared/phone";
import { type AuthApp, authApp } from "~/auth";
import { codeOf } from "~/codes";
import { clearDatabase } from "~/db";
import { fakeE164, fakeEmail, signedIn } from "~/fixtures";
import { graphql } from "~/generated/graphql";

// The moderators' account lookup (spec §5.13): who an account is, by name or
// phone, with the phone masked and no e-mail, and the moderators named.

const ACCOUNTS_QUERY = graphql(`
  query ModerationAccounts($search: String, $first: Int, $after: String) {
    moderationAccounts(search: $search, first: $first, after: $after) {
      totalCount
      pageInfo { endCursor hasNextPage }
      edges { node { id displayName phone email trustScore suspendedAt } }
    }
  }
`);
const ACCOUNT_QUERY = graphql(`
  query ModerationAccount($id: ID!) {
    moderationAccount(id: $id) {
      id displayName phone email trustScore suspendedAt
    }
  }
`);
const MODERATORS_QUERY = graphql(`
  query ModerationModeratorAccounts {
    moderators { id account { id displayName phone email } }
  }
`);

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  kit = authApp();
});
afterEach(async () => {
  await kit.auth.background.settled();
});

async function staff(n: number, role: "moderators" | "admins") {
  const person = await signedIn(kit, {
    phone: fakeE164(n),
    name: `Staff ${n}`,
  });
  await kit.auth.permissions.grant(PLATFORM, role, {
    type: "user",
    id: person.account.id,
  });
  return person;
}

const search = (token: string, variables: Record<string, unknown>) =>
  kit.client(token).query(ACCOUNTS_QUERY, { variables });

describe("the guard", () => {
  test("a plain account and a visitor look nothing up", async () => {
    const plain = await signedIn(kit, { phone: fakeE164(5) });
    for (const result of [
      await search(plain.token, {}),
      await kit.client(plain.token).query(ACCOUNT_QUERY, {
        variables: { id: plain.account.id },
      }),
    ]) {
      expect(codeOf(result)).toBe("auth.errors.forbidden");
      expect(result.data).toBeNull();
    }
    expect(codeOf(await kit.client().query(ACCOUNTS_QUERY))).toBe(
      "auth.errors.unauthenticated",
    );
  });

  test("a moderator and the platform admin both look up", async () => {
    const mod = await staff(9, "moderators");
    const admin = await staff(10, "admins");
    for (const person of [mod, admin]) {
      const result = await search(person.token, {});
      expect(result.errors).toBeUndefined();
      expect(result.data?.moderationAccounts.totalCount).toBe(2);
    }
  });
});

describe("the search", () => {
  test("finds a name in any case, by prefix or inside, and takes a dot literally", async () => {
    const mod = await staff(9, "moderators");
    await signedIn(kit, { phone: fakeE164(21), name: "Awa Mballa" });
    await signedIn(kit, { phone: fakeE164(22), name: "Paul Tawa" });
    await signedIn(kit, { phone: fakeE164(23), name: "A.B Dupont" });
    const names = async (text: string) =>
      (await search(mod.token, { search: text })).data?.moderationAccounts.edges
        .map((e) => e.node.displayName)
        .sort();
    expect(await names("AWA")).toEqual(["Awa Mballa", "Paul Tawa"]);
    expect(await names("mballa")).toEqual(["Awa Mballa"]);
    expect(await names("a.b")).toEqual(["A.B Dupont"]);
    expect(await names(".*")).toEqual([]);
    expect(await names("nobody")).toEqual([]);
  });

  test("finds a phone by its whole number only, never by part of it", async () => {
    const mod = await staff(9, "moderators");
    const target = await signedIn(kit, { phone: fakeE164(31), name: "Fatou" });
    await signedIn(kit, { phone: fakeE164(32), name: "Samuel" });
    const ids = async (text: string) =>
      (
        await search(mod.token, { search: text })
      ).data?.moderationAccounts.edges.map((e) => e.node.id);
    expect(await ids("+237 6 00 00 00 31")).toEqual([target.account.id]);
    expect(await ids("+237600000031")).toEqual([target.account.id]);
    for (const part of ["00 00 32", "+237 6 00 00 00 3", "600000031", "31"]) {
      expect(await ids(part)).toEqual([]);
    }
  });

  test("pages with a cursor and counts every match", async () => {
    const mod = await staff(9, "moderators");
    for (let n = 40; n < 45; n++) {
      await signedIn(kit, { phone: fakeE164(n), name: `Page ${n}` });
    }
    const seen: string[] = [];
    let after: string | null = null;
    let pages = 0;
    for (;;) {
      const result: Awaited<ReturnType<typeof search>> = await search(
        mod.token,
        { search: "Page", first: 2, after },
      );
      const connection = result.data?.moderationAccounts;
      expect(connection?.totalCount).toBe(5);
      seen.push(...(connection?.edges.map((e) => e.node.id) ?? []));
      pages += 1;
      if (!connection?.pageInfo.hasNextPage) break;
      after = connection.pageInfo.endCursor ?? null;
    }
    expect(pages).toBe(3);
    expect(new Set(seen).size).toBe(5);
  });
});

describe("what a moderator reads of another account", () => {
  test("the phone masked, no e-mail, the trust score and suspension kept", async () => {
    const mod = await staff(9, "moderators");
    const other = await signedIn(kit, { phone: fakeE164(51), name: "Odile" });
    const suspendedAt = new Date("2026-12-01T09:00:00Z");
    await kit.auth.accounts.update(other.account, { suspendedAt });
    const phone = fakeE164(51);
    const list = await search(mod.token, { search: "Odile" });
    const one = await kit.client(mod.token).query(ACCOUNT_QUERY, {
      variables: { id: other.account.id },
    });
    for (const node of [
      list.data?.moderationAccounts.edges[0]?.node,
      one.data?.moderationAccount,
    ]) {
      expect(node).toMatchObject({
        id: other.account.id,
        displayName: "Odile",
        phone: maskPhone(phone),
        email: null,
        trustScore: 50,
        suspendedAt: suspendedAt.toISOString(),
      });
    }
    const raw = JSON.stringify([list, one]);
    expect(raw).not.toContain(phone);
    expect(raw).not.toContain(fakeEmail(phone));
  });

  test("an account with no phone has none to mask", async () => {
    const mod = await staff(9, "moderators");
    const bare = await signedIn(kit, { phone: fakeE164(52), name: "Nophone" });
    await kit.auth.accounts.update(bare.account, {
      contactPhone: null,
      provenPhone: null,
    });
    const one = await kit.client(mod.token).query(ACCOUNT_QUERY, {
      variables: { id: bare.account.id },
    });
    expect(one.data?.moderationAccount.phone).toBeNull();
  });
});

describe("an unknown or erased account", () => {
  test("is never listed and is not found", async () => {
    const mod = await staff(9, "moderators");
    const gone = await signedIn(kit, {
      phone: fakeE164(61),
      name: "Erased One",
    });
    // The tombstone alone is enough, even when a row is still there.
    await kit.auth.accounts.tombstone(gone.account.id, new Date());
    const list = await search(mod.token, { search: "Erased" });
    expect(list.data?.moderationAccounts.edges).toEqual([]);
    const all = await search(mod.token, {});
    expect(all.data?.moderationAccounts.edges.map((e) => e.node.id)).toEqual([
      mod.account.id,
    ]);
    for (const id of [gone.account.id, crypto.randomUUID()]) {
      const one = await kit.client(mod.token).query(ACCOUNT_QUERY, {
        variables: { id },
      });
      expect(codeOf(one)).toBe("moderation.errors.account-not-found");
    }
    expect(
      await mongo.db.accounts.count({ _id: gone.account.id as never }),
    ).toBe(1);
  });
});

describe("Moderator.account", () => {
  test("names the moderators, the phone masked and no e-mail", async () => {
    const mod = await staff(9, "moderators");
    const admin = await staff(10, "admins");
    const result = await kit.client(admin.token).query(MODERATORS_QUERY);
    expect(result.data?.moderators).toEqual([
      {
        id: mod.account.id,
        account: {
          id: mod.account.id,
          displayName: "Staff 9",
          phone: maskPhone(fakeE164(9)),
          email: null,
        },
      },
    ]);
    expect(JSON.stringify(result)).not.toContain(fakeE164(9));
  });

  test("skips a moderator whose account was erased, the relation left in place", async () => {
    const mod = await staff(9, "moderators");
    const gone = await staff(11, "moderators");
    const admin = await staff(10, "admins");
    await kit.auth.accounts.tombstone(gone.account.id, new Date());
    await kit.auth.accounts.delete(gone.account.id);
    expect(
      await kit.auth.permissions.can(
        { type: "user", id: gone.account.id },
        "moderate",
        PLATFORM,
      ),
    ).toBe(true);
    const result = await kit.client(admin.token).query(MODERATORS_QUERY);
    expect(result.errors).toBeUndefined();
    expect(result.data?.moderators.map((m) => m.id)).toEqual([mod.account.id]);
  });

  test("stays the platform admin's alone", async () => {
    const mod = await staff(9, "moderators");
    expect(codeOf(await kit.client(mod.token).query(MODERATORS_QUERY))).toBe(
      "auth.errors.forbidden",
    );
  });
});
