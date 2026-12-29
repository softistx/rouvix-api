import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mongo } from "@/config/db";
import { scoped } from "@/tenancy";
import { type AuthApp, authApp } from "~/auth";
import { codeOf } from "~/codes";
import { clearDatabase, resetConfig } from "~/db";
import { graphql } from "~/generated/graphql";
import { listingsAs } from "~/listings";
import { registerOf, verify } from "~/register";

// An organisation's conversations are its agents' together: any agent reads,
// writes, proposes and confirms; the claimant sees the organisation's name,
// never the account of an agent (spec §5.10, §5.11).

const RECEIVE = graphql(`
  mutation RegConvReceive($slug: String!, $input: RegisterIntakeInput!) {
    receiveRegisterItem(slug: $slug, input: $input) { id }
  }
`);
const PUBLISH = graphql(`
  mutation RegConvPublish($slug: String!, $id: ID!, $input: RegisterPublishInput!) {
    publishRegisterEntry(slug: $slug, id: $id, input: $input) { id listingId status }
  }
`);
const HAND_OVER = graphql(`
  mutation RegConvHandOver($slug: String!, $id: ID!, $handoverId: ID!, $code: String!) {
    handOverRegisterEntry(slug: $slug, id: $id, handoverId: $handoverId, code: $code) {
      status
    }
  }
`);
const PENDING = graphql(`
  query RegConvPending($slug: String!) {
    registerEntries(slug: $slug) {
      edges { node { number handover {
        id status claimantName claimantPictureVersion conversationId
        placeName placeCity codeExpiresAt
      } } }
    }
  }
`);
const QUEUES = graphql(`
  query RegConvQueues($slug: String!) {
    organisationQueues(slug: $slug) {
      waitingClaimCount
      entriesWithWaitingClaimCount
    }
  }
`);
const CLAIM_QUEUE = graphql(`
  query RegChatClaimQueue($slug: String!, $status: RegisterStatus) {
    registerEntries(slug: $slug, queue: WAITING_CLAIM, status: $status) {
      totalCount
      edges { node { id } }
    }
  }
`);
const CREATE_CLAIM = graphql(`
  mutation RegConvClaim($input: CreateClaimInput!) { createClaim(input: $input) { id } }
`);
const ACCEPT_CLAIM = graphql(`
  mutation RegConvAcceptClaim($id: ID!) { acceptClaim(id: $id) { id status } }
`);
const MINE = graphql(`
  query RegConvMine {
    myConversations { id other { displayName finderBadge } }
  }
`);
const THREAD = graphql(`
  query RegConvThread($id: ID!) {
    conversation(id: $id) {
      id other { displayName finderBadge }
      messages { totalCount edges { node { id mine text } } }
      handover { id status placeName }
    }
  }
`);
const SEND = graphql(`
  mutation RegConvSend($conversationId: ID!, $text: String!) {
    sendMessage(conversationId: $conversationId, text: $text) { id text }
  }
`);
const PLACES = graphql(`
  query RegConvPlaces($conversationId: ID!) {
    suggestSafePlaces(conversationId: $conversationId) {
      distanceM place { id name kind }
    }
  }
`);
const PROPOSE = graphql(`
  mutation RegConvPropose($conversationId: ID!, $safePlaceId: ID!, $at: DateTime!) {
    proposeHandover(conversationId: $conversationId, safePlaceId: $safePlaceId, at: $at) {
      id status
    }
  }
`);
const ACCEPT = graphql(`
  mutation RegConvAccept($conversationId: ID!) {
    acceptHandover(conversationId: $conversationId) { code }
  }
`);
const CONFIRM = graphql(`
  mutation RegConvConfirm($conversationId: ID!, $code: String!) {
    confirmHandover(conversationId: $conversationId, code: $code) { status }
  }
`);

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});
afterEach(async () => {
  await kit.auth.background.settled();
});

const intake = {
  foundAt: new Date().toISOString().slice(0, 10),
  categoryKey: "WALLET_BAG",
  title: "Portefeuille brun",
  photoKeys: [] as string[],
};
const publishing = {
  attributes: { colours: ["brun"], brand: null, marks: "une initiale" },
  questions: [{ prompt: "Quelle initiale est brodée ?", answer: "Z" }],
};
const at = () => new Date(Date.now() + 2 * 86_400_000).toISOString();

// The organisation's published item, claimed by a citizen (viewer 30) and the
// claim accepted by the organisation's agent: the shared chat exists.
async function claimWaiting() {
  const org = await registerOf(kit, "mairie-douala");
  const { agent, slug } = org;
  const made = await kit
    .client(agent.token)
    .query(RECEIVE, { variables: { slug, input: intake } });
  const entryId = made.data?.receiveRegisterItem.id as string;
  const published = await kit
    .client(agent.token)
    .query(PUBLISH, { variables: { slug, id: entryId, input: publishing } });
  expect(published.errors).toBeUndefined();
  const listingId = published.data?.publishRegisterEntry.listingId as string;
  const claimant = await listingsAs(kit, 30);
  const claim = await kit.client(claimant.token).query(CREATE_CLAIM, {
    variables: { input: { listingId, answers: ["Z"] } as never },
  });
  expect(claim.errors).toBeUndefined();
  const claimId = claim.data?.createClaim.id as string;
  return { ...org, entryId, claimant, claimId };
}

async function claimed() {
  const waiting = await claimWaiting();
  const { agent } = waiting;
  const decided = await kit.client(agent.token).query(ACCEPT_CLAIM, {
    variables: { id: waiting.claimId },
  });
  expect(decided.errors).toBeUndefined();
  const seen = await kit.client(waiting.admin.token).query(MINE);
  const conversationId = seen.data?.myConversations[0]?.id as string;
  return { ...waiting, conversationId, mine: seen };
}

// A verified partner nearby that offers itself as a safe place; the admin of
// `org` proposes it, the claimant accepts: the code is the claimant's.
async function agreed(org: Awaited<ReturnType<typeof claimed>>) {
  const partner = await registerOf(kit, "poste-douala", 11);
  await verify(partner.organisation._id);
  await partner.admin.services.organisations.setSafePlace(
    partner.admin.viewer,
    partner.organisation._id,
    true,
  );
  const { conversationId } = org;
  const places = await kit
    .client(org.admin.token)
    .query(PLACES, { variables: { conversationId } });
  const place = places.data?.suggestSafePlaces.find(
    (s) => s.place.name === partner.organisation.name,
  );
  expect(place).toBeDefined();
  const proposed = await kit.client(org.admin.token).query(PROPOSE, {
    variables: {
      conversationId,
      safePlaceId: place?.place.id as string,
      at: at(),
    },
  });
  expect(proposed.errors).toBeUndefined();
  const accepted = await kit
    .client(org.claimant.token)
    .query(ACCEPT, { variables: { conversationId } });
  return {
    code: accepted.data?.acceptHandover.code as string,
    handoverId: proposed.data?.proposeHandover.id as string,
  };
}

describe("an organisation's item claimed by a citizen", () => {
  test("every agent holds the chat, and the claimant sees the name only", async () => {
    const org = await claimed();
    const { admin, agent, claimant, conversationId, organisation } = org;
    expect(org.mine.data?.myConversations).toHaveLength(1);
    expect(
      (await kit.client(agent.token).query(MINE)).data?.myConversations,
    ).toHaveLength(1);
    const claimantMine = await kit.client(claimant.token).query(MINE);
    expect(claimantMine.data?.myConversations[0]?.id).toBe(conversationId);

    // One agent writes, the other reads it.
    await kit.client(agent.token).query(SEND, {
      variables: { conversationId, text: "Bonjour, venez au guichet." },
    });
    const adminThread = await kit
      .client(admin.token)
      .query(THREAD, { variables: { id: conversationId } });
    expect(
      adminThread.data?.conversation.messages.edges.map((e) => e.node.text),
    ).toEqual(["Bonjour, venez au guichet."]);

    // The claimant sees the organisation's name and no agent account.
    const claimantThread = await kit
      .client(claimant.token)
      .query(THREAD, { variables: { id: conversationId } });
    expect(claimantThread.data?.conversation.other.displayName).toBe(
      organisation.name,
    );
    const raw = JSON.stringify(claimantThread) + JSON.stringify(claimantMine);
    for (const secret of [
      agent.account.id,
      admin.account.id,
      agent.viewer.phone,
      admin.viewer.phone,
      kit.names.get(agent.account.id),
    ]) {
      expect(raw).not.toContain(String(secret));
    }
  });

  test("an agent hands the entry over with the code the claimant reads out", async () => {
    const org = await claimed();
    const { code, handoverId } = await agreed(org);
    const { admin, entryId, slug } = org;
    const wrong = await kit.client(admin.token).query(HAND_OVER, {
      variables: { slug, id: entryId, handoverId, code: "000000" },
    });
    expect(wrong.errors).toBeDefined();
    const done = await kit.client(admin.token).query(HAND_OVER, {
      variables: { slug, id: entryId, handoverId, code },
    });
    expect(done.errors).toBeUndefined();
    expect(done.data?.handOverRegisterEntry.status).toBe("HANDED_OVER");
    const twice = await kit.client(admin.token).query(HAND_OVER, {
      variables: { slug, id: entryId, handoverId, code },
    });
    expect(codeOf(twice)).toBe("register.errors.invalid-status");
  });

  test("a person outside the organisation reads none of its chats", async () => {
    const { conversationId } = await claimed();
    const stranger = await listingsAs(kit, 31);
    const refused = await kit
      .client(stranger.token)
      .query(THREAD, { variables: { id: conversationId } });
    expect(codeOf(refused)).toBe("conversations.errors.not-participant");
  });

  test("an agent who accepted the claim and was removed since reads, writes and confirms nothing", async () => {
    const org = await claimed();
    const { admin, agent, conversationId, organisation } = org;
    const { code } = await agreed(org);
    const member = await scoped(mongo.db.members, organisation._id).findFirst({
      accountId: agent.account.id,
    });
    await admin.services.members.remove(organisation._id, String(member?._id));

    const read = await kit
      .client(agent.token)
      .query(THREAD, { variables: { id: conversationId } });
    const sent = await kit
      .client(agent.token)
      .query(SEND, { variables: { conversationId, text: "Encore moi" } });
    const confirmed = await kit
      .client(agent.token)
      .query(CONFIRM, { variables: { conversationId, code } });
    for (const result of [read, sent, confirmed]) {
      expect(codeOf(result)).toBe("conversations.errors.not-participant");
    }
    expect(
      (await kit.client(agent.token).query(MINE)).data?.myConversations,
    ).toEqual([]);
  });
});

describe("what waits at the counter", () => {
  test("the claim queue lists the claimed entry while it waits", async () => {
    const { agent, slug, entryId, claimId } = await claimWaiting();
    const other = await registerOf(kit, "mairie-yaounde", 11);
    const queue = async (variables: {
      slug: string;
      status?: "STORED" | "PUBLISHED";
    }) => {
      const token = variables.slug === slug ? agent.token : other.agent.token;
      const found = await kit.client(token).query(CLAIM_QUEUE, { variables });
      expect(found.errors).toBeUndefined();
      return found.data?.registerEntries.edges.map((edge) => edge.node.id);
    };
    expect(await queue({ slug })).toEqual([entryId]);
    expect(await queue({ slug, status: "PUBLISHED" })).toEqual([entryId]);
    expect(await queue({ slug, status: "STORED" })).toEqual([]);
    expect(await queue({ slug: other.slug })).toEqual([]);
    await kit
      .client(agent.token)
      .query(ACCEPT_CLAIM, { variables: { id: claimId } });
    expect(await queue({ slug })).toEqual([]);
  });

  test("a claim is counted while it waits, for its organisation only", async () => {
    const { agent, slug, claimId } = await claimWaiting();
    const other = await registerOf(kit, "mairie-yaounde", 11);
    const counts = async (token: string, of: string) =>
      (await kit.client(token).query(QUEUES, { variables: { slug: of } })).data
        ?.organisationQueues;
    const count = async (token: string, of: string) =>
      (await counts(token, of))?.waitingClaimCount;
    expect(await counts(agent.token, slug)).toEqual({
      waitingClaimCount: 1,
      entriesWithWaitingClaimCount: 1,
    });
    expect(await count(other.agent.token, other.slug)).toBe(0);
    await kit
      .client(agent.token)
      .query(ACCEPT_CLAIM, { variables: { id: claimId } });
    expect(await count(agent.token, slug)).toBe(0);
  });

  test("an entry shows its agreed handover, then none once handed over", async () => {
    const org = await claimed();
    const { admin, agent, slug, entryId, claimant } = org;
    const pending = async () => {
      const read = await kit
        .client(agent.token)
        .query(PENDING, { variables: { slug } });
      expect(read.errors).toBeUndefined();
      return read;
    };
    const handoverOf = async () =>
      (await pending()).data?.registerEntries.edges[0]?.node.handover;
    expect(await handoverOf()).toBeNull();

    const { code, handoverId } = await agreed(org);
    const thread = await kit
      .client(agent.token)
      .query(THREAD, { variables: { id: org.conversationId } });
    const read = await pending();
    expect(read.data?.registerEntries.edges[0]?.node.handover).toMatchObject({
      id: handoverId,
      status: "AGREED",
      claimantName: thread.data?.conversation.other.displayName,
      // This kit's Clavix holds no photo; the address takes the conversation.
      claimantPictureVersion: null,
      conversationId: org.conversationId,
      placeCity: "Douala",
    });
    const raw = JSON.stringify(read);
    for (const secret of [
      code,
      claimant.account.id,
      claimant.viewer.phone,
      claimant.viewer.email,
    ]) {
      if (secret) expect(raw).not.toContain(secret);
    }

    await kit.client(admin.token).query(HAND_OVER, {
      variables: { slug, id: entryId, handoverId, code },
    });
    expect(await handoverOf()).toBeNull();
  });
});
