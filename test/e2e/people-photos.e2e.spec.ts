import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { PLATFORM } from "@/auth/access";
import type { ClavixProfile } from "@/config/clavix";
import { mongo } from "@/config/db";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase, resetConfig } from "~/db";
import { fakeE164, signedIn } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { listingsAs } from "~/listings";
import { ask, operatorOf, taken } from "~/platform";
import { registerOf } from "~/register";
import { publishFound } from "~/search";

// The photos of the people a viewer is shown: who reads each route, and that
// every refusal is the same 404 telling no account and no Clavix address.

const CREATE_CLAIM = graphql(`
  mutation PhotoCreateClaim($input: CreateClaimInput!) {
    createClaim(input: $input) { id }
  }
`);
const ACCEPT_CLAIM = graphql(`
  mutation PhotoAcceptClaim($id: ID!) { acceptClaim(id: $id) { id } }
`);
const MINE = graphql(`
  query PhotoMine {
    myConversations { id other { pictureVersion } }
  }
`);
const LOOKUP = graphql(`
  query PhotoLookup($id: ID!) {
    moderationAccount(id: $id) { hasPicture pictureVersion }
  }
`);

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

let kit: AuthApp;
// The accounts Clavix holds no photo for.
let bare: Set<string>;

beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  bare = new Set();
  kit = authApp({
    profileOf: async (sub): Promise<ClavixProfile> => ({
      email: "person@rouvix.test",
      emailVerified: true,
      name: "Test Person",
      picture: bare.has(sub) ? null : `https://clavix.test/avatars/${sub}.png`,
    }),
    readPicture: (async () =>
      new Response(png, {
        headers: { "content-type": "image/png" },
      })) as unknown as typeof fetch,
  });
});
afterEach(async () => {
  await kit.auth.background.settled();
});

async function read(path: string, token: string | null) {
  const response = await kit.app.fetch(
    new Request(`http://localhost/media/${path}/picture`, {
      headers: {
        "x-rouvix-client": "spec",
        ...(token && { authorization: `Bearer ${token}` }),
      },
    }),
  );
  return {
    status: response.status,
    headers: [...response.headers]
      .filter(([name]) => !["date", "x-request-id"].includes(name))
      .sort(),
    body: Buffer.from(await response.arrayBuffer()).toString("latin1"),
  };
}

// Every one of `refused` is the same 404 as an anonymous read of nobody.
async function sameRefusal(
  kind: string,
  refused: [id: string, token: string | null][],
) {
  const nobody = await read(`${kind}/nobody`, null);
  expect(nobody.status).toBe(404);
  for (const [id, token] of refused) {
    expect(await read(`${kind}/${id}`, token)).toEqual(nobody);
  }
}

async function streams(path: string, token: string, hidden: string) {
  const answer = await read(path, token);
  expect(answer.status).toBe(200);
  expect(answer.body).toBe(Buffer.from(png).toString("latin1"));
  const told = JSON.stringify(answer.headers);
  expect(told).not.toContain(hidden);
  expect(told).not.toContain("clavix.test");
}

const person = (n: number) =>
  signedIn(kit, { phone: fakeE164(n), name: `Person ${n}` });
type Person = Awaited<ReturnType<typeof person>>;

const suspend = ({ account }: { account: Person["account"] }) =>
  kit.auth.accounts.update(account, { suspendedAt: new Date() });

async function staff(n: number, role: "moderators" | "admins") {
  const made = await person(n);
  await kit.auth.permissions.grant(PLATFORM, role, {
    type: "user",
    id: made.account.id,
  });
  return made;
}

describe("an account's photo", () => {
  test("is the holder's and the moderators', and a 404 to the rest", async () => {
    const holder = await person(1);
    const plain = await person(2);
    const moderator = await staff(3, "moderators");
    const admin = await staff(4, "admins");
    const suspended = await staff(5, "moderators");
    await suspend(suspended);
    const id = holder.account.id;
    for (const { token } of [holder, moderator, admin]) {
      expect((await read(`accounts/${id}`, token)).status).toBe(200);
    }
    await sameRefusal("accounts", [
      [id, null],
      [id, plain.token],
      [id, suspended.token],
      ["unknown", plain.token],
      ["%00", null],
    ]);
    const looked = await kit
      .client(moderator.token)
      .query(LOOKUP, { variables: { id } });
    expect(looked.data?.moderationAccount).toEqual({
      hasPicture: true,
      pictureVersion: expect.stringMatching(/^\d{1,10}$/),
    });
  });
});

// A chat between a finder (1) and a claimant (2) over an accepted claim.
async function chat() {
  const finder = await listingsAs(kit, 1);
  const claimant = await listingsAs(kit, 2);
  const listing = await publishFound(finder);
  const made = await kit.client(claimant.token).query(CREATE_CLAIM, {
    variables: {
      input: {
        listingId: listing._id.toHexString(),
        answers: ["Z"],
      } as never,
    },
  });
  const decided = await kit.client(finder.token).query(ACCEPT_CLAIM, {
    variables: { id: made.data?.createClaim.id as string },
  });
  expect(decided.errors).toBeUndefined();
  const mine = await kit.client(finder.token).query(MINE);
  const id = mine.data?.myConversations[0]?.id as string;
  return { id, finder, claimant, mine };
}

describe("a conversation's other side", () => {
  test("is shown to both sides without its account id", async () => {
    const { id, finder, claimant, mine } = await chat();
    expect(mine.data?.myConversations[0]?.other.pictureVersion).toMatch(
      /^\d{1,10}$/,
    );
    expect(JSON.stringify(mine)).not.toContain(claimant.viewer.id);
    expect(JSON.stringify(mine)).not.toContain("clavix.test");
    const path = `conversations/${id}`;
    await streams(path, finder.token, claimant.viewer.id);
    await streams(path, claimant.token, finder.viewer.id);
  });

  test("is a 404 to everyone else, and without a photo", async () => {
    const { id, finder, claimant } = await chat();
    const outsider = await person(3);
    await sameRefusal("conversations", [
      [id, null],
      [id, outsider.token],
      ["0123456789abcdef01234567", finder.token],
      ["not-an-id", finder.token],
    ]);
    bare.add(claimant.viewer.id);
    kit.identity.forget(claimant.viewer.id);
    await sameRefusal("conversations", [[id, finder.token]]);
    await suspend(await person(2));
    await sameRefusal("conversations", [[id, claimant.token]]);
  });

  test("is never an organisation: only its agents see the claimant", async () => {
    const { id, finder, claimant } = await chat();
    const { agent, organisation } = await registerOf(kit, "mairie-a", 10);
    await mongo.db.conversations.raw.updateOne(
      {},
      { $set: { orgId: organisation._id } },
    );
    await streams(`conversations/${id}`, agent.token, claimant.viewer.id);
    await sameRefusal("conversations", [
      [id, claimant.token],
      [id, finder.token],
    ]);
  });
});

describe("an operator's photo", () => {
  test("is shown to operators alone, by the operator's own id", async () => {
    const owner = await operatorOf(kit, 1, "owner");
    const viewer = await operatorOf(kit, 2, "viewer");
    const plain = await person(3);
    const listed = await ask(
      kit,
      viewer.token,
      "query { operators { id isSelf pictureVersion } }",
    );
    const operators = taken<
      { id: string; isSelf: boolean; pictureVersion: string }[]
    >(listed, "operators");
    const other = operators.find((one) => !one.isSelf);
    if (other === undefined) throw new Error("expected another operator");
    expect(other.pictureVersion).toMatch(/^\d{1,10}$/);
    expect(JSON.stringify(listed)).not.toContain(owner.account.id);
    await streams(`operators/${other.id}`, viewer.token, owner.account.id);
    await sameRefusal("operators", [
      [other.id, null],
      [other.id, plain.token],
      ["unknown", viewer.token],
      ["%00", viewer.token],
    ]);
    await suspend(viewer);
    await sameRefusal("operators", [[other.id, viewer.token]]);
  });
});
