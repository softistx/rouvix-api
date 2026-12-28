import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { ObjectId } from "mongodb";
import { mongo } from "@/config/db";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase, resetConfig } from "~/db";
import { listingsAs } from "~/listings";
import { ask, taken } from "~/platform";
import { registerOf } from "~/register";

// A suspended organisation is read-only: its people read, nobody writes for
// it, the citizen who deals with it keeps their own side, and a restore opens
// everything again.

const SUSPENDED = "organisations.errors.suspended";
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

const suspend = (id: ObjectId, at: Date | null = new Date()) =>
  mongo.db.organisations.raw.updateOne(
    { _id: id },
    { $set: { suspendedAt: at } },
  );

const RECEIVE = `mutation { receiveRegisterItem(slug: "${SLUG}", input: { foundAt: "2026-12-01", categoryKey: "WALLET_BAG", title: "Portefeuille brun", photoKeys: [] }) { id } }`;
const PUBLISH = `mutation($id: ID!) { publishRegisterEntry(slug: "${SLUG}", id: $id, input: { attributes: { colours: ["brun"], brand: null, marks: "une initiale" }, questions: [{ prompt: "Quelle initiale ?", answer: "Z" }] }) { listingId } }`;
const CLAIM = `mutation($listingId: ID!) { createClaim(input: { listingId: $listingId, answers: ["Z"] }) { id } }`;
const ACCEPT = `mutation($id: ID!) { acceptClaim(id: $id) { id } }`;
const REJECT = `mutation($id: ID!) { rejectClaim(id: $id) { id } }`;
const SEND = `mutation($id: ID!) { sendMessage(conversationId: $id, text: "Bonjour") { id } }`;

// The organisation's published item, claimed by a citizen (viewer 30).
async function claimWaiting() {
  const org = await registerOf(kit, SLUG);
  const { agent } = org;
  const made = await ask(kit, agent.token, RECEIVE);
  const entryId = taken<{ id: string }>(made, "receiveRegisterItem").id;
  const published = await ask(kit, agent.token, PUBLISH, { id: entryId });
  const { listingId } = taken<{
    listingId: string;
  }>(published, "publishRegisterEntry");
  const claimant = await listingsAs(kit, 30);
  const claimed = await ask(kit, claimant.token, CLAIM, { listingId });
  const claimId = taken<{ id: string }>(claimed, "createClaim").id;
  return { ...org, entryId, listingId, claimant, claimId };
}

describe("a suspended organisation", () => {
  test("refuses every write of its people, keeps their reads, and reopens", async () => {
    const org = await claimWaiting();
    const { admin, agent, organisation, listingId, entryId } = org;
    const members = await ask(
      kit,
      admin.token,
      `query { organisationMembers(slug: "${SLUG}") { edges { node { id role } } } }`,
    );
    const { edges } = taken<{
      edges: { node: { id: string; role: string } }[];
    }>(members, "organisationMembers");
    const memberId = edges.find((e) => e.node.role === "AGENT")?.node.id;
    const invited = await ask(
      kit,
      admin.token,
      `mutation { inviteMember(slug: "${SLUG}", email: "later@rouvix.test", role: AGENT) { token } }`,
    );
    const { token } = taken<{ token: string }>(invited, "inviteMember");
    await suspend(organisation._id);

    const reads = [
      `query { organisation(slug: "${SLUG}") { id suspendedAt } }`,
      `query { registerEntries(slug: "${SLUG}") { totalCount } }`,
    ];
    for (const read of reads) {
      for (const who of [admin, agent]) {
        const found = await ask(kit, who.token, read);
        expect([read, found.code]).toEqual([read, undefined]);
      }
    }
    const listed = `query { organisationMembers(slug: "${SLUG}") { totalCount } }`;
    expect((await ask(kit, admin.token, listed)).code).toBeUndefined();

    const writes: [string, string, Record<string, unknown>?][] = [
      [agent.token, RECEIVE],
      [agent.token, PUBLISH, { id: entryId }],
      [agent.token, ACCEPT, { id: org.claimId }],
      [agent.token, REJECT, { id: org.claimId }],
      [agent.token, `mutation { extendListing(id: "${listingId}") { id } }`],
      [
        agent.token,
        `mutation { closeListing(id: "${listingId}", reason: GIVEN_UP) { id } }`,
      ],
      [agent.token, `mutation { removeListing(id: "${listingId}") }`],
      [
        admin.token,
        `mutation { inviteMember(slug: "${SLUG}", email: "x@rouvix.test", role: AGENT) { token } }`,
      ],
      [
        admin.token,
        `mutation { setMemberRole(slug: "${SLUG}", memberId: "${memberId}", role: ADMIN) { id } }`,
      ],
      [
        admin.token,
        `mutation { removeMember(slug: "${SLUG}", memberId: "${memberId}") }`,
      ],
      [
        admin.token,
        `mutation { setSafePlace(slug: "${SLUG}", safe: false) { id } }`,
      ],
      [
        admin.token,
        `mutation { updateOrganisation(slug: "${SLUG}", input: {}, version: 0) { id } }`,
      ],
      [
        admin.token,
        `mutation { requestVerification(slug: "${SLUG}", documents: ["nothing"]) { id } }`,
      ],
    ];
    for (const [who, query, variables] of writes) {
      const refused = await ask(kit, who, query, variables);
      expect([query, refused.code]).toEqual([query, SUSPENDED]);
    }

    const late = await listingsAs(kit, 31);
    const joined = await ask(
      kit,
      late.token,
      `mutation { acceptMembership(token: "${token}") { role } }`,
    );
    expect(joined.code).toBeDefined();
    const claim = await ask(kit, late.token, CLAIM, { listingId });
    expect(claim.code).toBe(SUSPENDED);

    await suspend(organisation._id, null);
    expect((await ask(kit, agent.token, RECEIVE)).code).toBeUndefined();
    expect(
      (await ask(kit, agent.token, ACCEPT, { id: org.claimId })).code,
    ).toBeUndefined();
  });

  test("leaves the claimant their side of the chat and their claim", async () => {
    const org = await claimWaiting();
    const { admin, agent, claimant, organisation, claimId } = org;
    await ask(kit, agent.token, ACCEPT, { id: claimId });
    const mine = await ask(
      kit,
      claimant.token,
      "query { myConversations { id } }",
    );
    const [{ id }] = taken<[{ id: string }]>(mine, "myConversations");
    await suspend(organisation._id);

    for (const who of [admin, agent]) {
      expect((await ask(kit, who.token, SEND, { id })).code).toBe(SUSPENDED);
      const block = await ask(
        kit,
        who.token,
        `mutation { blockConversation(conversationId: "${id}") { status } }`,
      );
      expect(block.code).toBe(SUSPENDED);
      const read = await ask(
        kit,
        who.token,
        `query { conversation(id: "${id}") { id } }`,
      );
      expect(read.code).toBeUndefined();
    }
    expect((await ask(kit, claimant.token, SEND, { id })).code).toBeUndefined();
  });

  test("lets a claimant withdraw", async () => {
    const { claimant, claimId, organisation } = await claimWaiting();
    await suspend(organisation._id);
    const withdrawn = await ask(
      kit,
      claimant.token,
      `mutation { withdrawClaim(id: "${claimId}") { id } }`,
    );
    expect(withdrawn.code).toBeUndefined();
  });
});
