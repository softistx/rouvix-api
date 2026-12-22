import { beforeEach, describe, expect, test } from "bun:test";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase } from "~/db";

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  kit = authApp();
});

const claims = { email: "Who@Rouvix.test", locale: "fr" as const };

describe("AccountsRepository", () => {
  test("upsertFromClaims makes the row once and never overwrites it", async () => {
    const sub = crypto.randomUUID();
    const first = await kit.auth.accounts.upsertFromClaims(sub, claims);
    const again = await kit.auth.accounts.upsertFromClaims(sub, {
      ...claims,
      email: "other@rouvix.test",
    });
    expect(first.email).toBe("who@rouvix.test");
    expect(again.email).toBe("who@rouvix.test");
    expect(await kit.auth.accounts.count()).toBe(1);
  });

  test("findByEmail ignores case and update answers null for an erased id", async () => {
    const sub = crypto.randomUUID();
    await kit.auth.accounts.upsertFromClaims(sub, claims);
    expect((await kit.auth.accounts.findByEmail("WHO@rouvix.test"))?.id).toBe(
      sub,
    );
    await kit.auth.accounts.delete(sub);
    expect(await kit.auth.accounts.find(sub)).toBeNull();
    expect(await kit.auth.accounts.update(sub, { trustScore: 1 })).toBeNull();
  });
});

describe("findLive", () => {
  test("answers the rows of the ids, erased and unknown ones left out", async () => {
    const { accounts } = kit.auth;
    const [kept, erased] = [crypto.randomUUID(), crypto.randomUUID()];
    for (const [index, id] of [kept, erased].entries()) {
      await accounts.upsertFromClaims(id, {
        email: `live${index}@rouvix.test`,
      });
    }
    await accounts.tombstone(erased, new Date());
    const found = await accounts.findLive([kept, erased, crypto.randomUUID()]);
    expect(found.map((one) => one.id)).toEqual([kept]);
  });
});
