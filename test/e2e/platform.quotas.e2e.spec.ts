import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { ObjectId } from "mongodb";
import { mongo } from "@/config/db";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase, resetConfig } from "~/db";
import { ask } from "~/platform";
import { registerOf } from "~/register";

// An organisation's limits, held by two calls at once: one passes, one is
// refused, whichever wins.

const EXCEEDED = "organisations.errors.quota-exceeded";
const SLUG = "mairie-douala";

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});
afterEach(async () => {
  await kit.auth.background.settled();
});

const limit = (id: ObjectId, quotas: Record<string, number | null>) =>
  mongo.db.organisations.raw.updateOne(
    { _id: id },
    {
      $set: {
        quotas: { maxMembers: null, maxRegisterEntries: null, ...quotas },
      },
    },
  );

const codes = async (token: string, queries: string[]) =>
  (await Promise.all(queries.map((query) => ask(kit, token, query))))
    .map((result) => result.code ?? "ok")
    .sort();

describe("the quotas", () => {
  test("two invitations for the last seat give one", async () => {
    const { admin, organisation } = await registerOf(kit, SLUG);
    await limit(organisation._id, { maxMembers: 3 });
    const invite = (email: string) =>
      `mutation { inviteMember(slug: "${SLUG}", email: "${email}", role: AGENT) { token } }`;
    expect(
      await codes(admin.token, [
        invite("one@rouvix.test"),
        invite("two@rouvix.test"),
      ]),
    ).toEqual(["ok", EXCEEDED].sort());
  });

  test("two intakes for the last register entry give one", async () => {
    const { agent, organisation } = await registerOf(kit, SLUG);
    await limit(organisation._id, { maxRegisterEntries: 1 });
    const receive = `mutation { receiveRegisterItem(slug: "${SLUG}", input: { foundAt: "2026-12-01", categoryKey: "WALLET_BAG", title: "Portefeuille", photoKeys: [] }) { id } }`;
    expect(await codes(agent.token, [receive, receive])).toEqual(
      ["ok", EXCEEDED].sort(),
    );
    expect((await ask(kit, agent.token, receive)).code).toBe(EXCEEDED);
  });
});
