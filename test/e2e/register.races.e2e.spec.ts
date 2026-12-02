import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mongo } from "@/config/db";
import { scoped } from "@/tenancy";
import { type AuthApp, authApp } from "~/auth";
import { codeOf } from "~/codes";
import { clearDatabase, resetConfig } from "~/db";
import { graphql } from "~/generated/graphql";
import { listingsAs } from "~/listings";
import { registerOf, verify } from "~/register";

// A register entry's hand over against a transfer or a destroy, and a handover
// confirmed outside the register: a confirmed handover never sits beside a
// transferred or destroyed entry (spec §5.12).

const RECEIVE = graphql(`
  mutation RegRaceReceive($slug: String!, $input: RegisterIntakeInput!) {
    receiveRegisterItem(slug: $slug, input: $input) { id }
  }
`);
const PUBLISH = graphql(`
  mutation RegRacePublish($slug: String!, $id: ID!, $input: RegisterPublishInput!) {
    publishRegisterEntry(slug: $slug, id: $id, input: $input) { listingId }
  }
`);
const HAND_OVER = graphql(`
  mutation RegRaceHandOver($slug: String!, $id: ID!, $handoverId: ID!, $code: String!) {
    handOverRegisterEntry(slug: $slug, id: $id, handoverId: $handoverId, code: $code) { status }
  }
`);
const TRANSFER = graphql(`
  mutation RegRaceTransfer($slug: String!, $id: ID!) {
    transferRegisterEntry(slug: $slug, id: $id, to: POLICE) { status }
  }
`);
const DESTROY = graphql(`
  mutation RegRaceDestroy($slug: String!, $id: ID!) {
    destroyRegisterEntry(slug: $slug, id: $id) { status }
  }
`);
const CREATE_CLAIM = graphql(`
  mutation RegRaceClaim($input: CreateClaimInput!) { createClaim(input: $input) { id } }
`);
const ACCEPT_CLAIM = graphql(`
  mutation RegRaceAcceptClaim($id: ID!) { acceptClaim(id: $id) { id } }
`);
const MINE = graphql(`query RegRaceMine { myConversations { id } }`);
const PLACES = graphql(`
  query RegRacePlaces($conversationId: ID!) {
    suggestSafePlaces(conversationId: $conversationId) { place { id name } }
  }
`);
const PROPOSE = graphql(`
  mutation RegRacePropose($conversationId: ID!, $safePlaceId: ID!, $at: DateTime!) {
    proposeHandover(conversationId: $conversationId, safePlaceId: $safePlaceId, at: $at) { id }
  }
`);
const ACCEPT = graphql(`
  mutation RegRaceAccept($conversationId: ID!) {
    acceptHandover(conversationId: $conversationId) { code }
  }
`);
const CONFIRM = graphql(`
  mutation RegRaceConfirm($conversationId: ID!, $code: String!) {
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

// An organisation's published entry whose handover is agreed at a partner's
// counter: the claimant holds the code.
async function agreed() {
  const org = await registerOf(kit, "mairie-douala");
  const { agent, slug } = org;
  const input = {
    foundAt: new Date().toISOString().slice(0, 10),
    categoryKey: "WALLET_BAG",
    title: "Portefeuille brun",
    photoKeys: [] as string[],
  };
  const made = await kit
    .client(agent.token)
    .query(RECEIVE, { variables: { slug, input } });
  const id = made.data?.receiveRegisterItem.id as string;
  const published = await kit.client(agent.token).query(PUBLISH, {
    variables: {
      slug,
      id,
      input: {
        attributes: { colours: ["brun"], brand: null, marks: "une initiale" },
        questions: [{ prompt: "Quelle initiale ?", answer: "Z" }],
      },
    },
  });
  const claimant = await listingsAs(kit, 30);
  const claim = await kit.client(claimant.token).query(CREATE_CLAIM, {
    variables: {
      input: {
        listingId: published.data?.publishRegisterEntry.listingId as string,
        answers: ["Z"],
      } as never,
    },
  });
  await kit.client(agent.token).query(ACCEPT_CLAIM, {
    variables: { id: claim.data?.createClaim.id as string },
  });
  const conversationId = (await kit.client(agent.token).query(MINE)).data
    ?.myConversations[0]?.id as string;
  const partner = await registerOf(kit, "poste-douala", 11);
  await verify(partner.organisation._id);
  await partner.admin.services.organisations.setSafePlace(
    partner.admin.viewer,
    partner.organisation._id,
    true,
  );
  const places = await kit
    .client(agent.token)
    .query(PLACES, { variables: { conversationId } });
  const proposed = await kit.client(agent.token).query(PROPOSE, {
    variables: {
      conversationId,
      safePlaceId: places.data?.suggestSafePlaces[0]?.place.id as string,
      at: new Date(Date.now() + 2 * 86_400_000).toISOString(),
    },
  });
  const accepted = await kit
    .client(claimant.token)
    .query(ACCEPT, { variables: { conversationId } });
  return {
    ...org,
    id,
    conversationId,
    handoverId: proposed.data?.proposeHandover.id as string,
    code: accepted.data?.acceptHandover.code as string,
  };
}

const entryOf = async (org: Awaited<ReturnType<typeof agreed>>) =>
  scoped(mongo.db.registerEntries, org.organisation._id).findFirst({});
const handoverStatus = async () =>
  (await mongo.db.handovers.findFirst({}))?.status;

describe("an entry's hand over against a transfer or a destroy", () => {
  test("a transfer racing the hand over is refused, and the entry is handed over", async () => {
    const org = await agreed();
    const { agent, admin, slug, id, handoverId, code } = org;
    const [handed, moved] = await Promise.all([
      kit
        .client(admin.token)
        .query(HAND_OVER, { variables: { slug, id, handoverId, code } }),
      kit.client(agent.token).query(TRANSFER, { variables: { slug, id } }),
    ]);
    expect(handed.errors).toBeUndefined();
    expect(codeOf(moved)).toBe("register.errors.invalid-status");
    expect((await entryOf(org))?.status).toBe("HANDED_OVER");
    expect(await handoverStatus()).toBe("CONFIRMED");
  });

  test("a destroy racing the hand over is refused, and the entry is handed over", async () => {
    const org = await agreed();
    const { agent, admin, slug, id, handoverId, code, organisation } = org;
    await scoped(mongo.db.registerEntries, organisation._id).updateMany(
      { _id: { $exists: true } },
      { $set: { receivedAt: new Date(Date.now() - 400 * 86_400_000) } },
    );
    const [handed, destroyed] = await Promise.all([
      kit
        .client(admin.token)
        .query(HAND_OVER, { variables: { slug, id, handoverId, code } }),
      kit.client(agent.token).query(DESTROY, { variables: { slug, id } }),
    ]);
    expect(handed.errors).toBeUndefined();
    expect(codeOf(destroyed)).toBe("register.errors.invalid-status");
    expect((await entryOf(org))?.status).toBe("HANDED_OVER");
    expect(await handoverStatus()).toBe("CONFIRMED");
  });

  test("a handover confirmed outside the register marks the entry, and a transfer is then refused", async () => {
    const org = await agreed();
    const { agent, slug, id, conversationId, code } = org;
    const confirmed = await kit
      .client(agent.token)
      .query(CONFIRM, { variables: { conversationId, code } });
    expect(confirmed.errors).toBeUndefined();
    expect((await entryOf(org))?.status).toBe("HANDED_OVER");
    const moved = await kit
      .client(agent.token)
      .query(TRANSFER, { variables: { slug, id } });
    expect(codeOf(moved)).toBe("register.errors.invalid-status");
    expect((await entryOf(org))?.status).toBe("HANDED_OVER");
  });
});
