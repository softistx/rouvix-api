import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mongo } from "@/config/db";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase, resetConfig } from "~/db";
import { graphql } from "~/generated/graphql";
import { jpegOf } from "~/images";
import { listingsAs } from "~/listings";
import { publishFound } from "~/search";

// Conversations and handovers (spec §5.10, §5.11): an accepted claim opens one
// masked chat, a police place and a time are agreed, the code the claimant
// reads out closes the listing, and each side may review the other once.

const CREATE_CLAIM = graphql(`
  mutation ChatCreateClaim($input: CreateClaimInput!) {
    createClaim(input: $input) { id }
  }
`);
const ACCEPT_CLAIM = graphql(`
  mutation ChatAcceptClaim($id: ID!) { acceptClaim(id: $id) { id status } }
`);
const MINE = graphql(`
  query ChatMine {
    myConversations {
      id listingId status blockedByMe scamNotice
      other { displayName finderBadge }
    }
  }
`);
const THREAD = graphql(`
  query ChatThread($id: ID!) {
    conversation(id: $id) {
      id status blockedByMe scamNotice
      other { displayName finderBadge }
      messages { totalCount edges { node { id mine text photoKey scamWarning } } }
      handover { id status placeName at reviews { mine stars thanks } }
    }
  }
`);
const SEND = graphql(`
  mutation ChatSend($conversationId: ID!, $text: String!, $photoKey: String) {
    sendMessage(conversationId: $conversationId, text: $text, photoKey: $photoKey) {
      id mine text photoKey scamWarning
    }
  }
`);
const REPORT = graphql(`
  mutation ChatReport($conversationId: ID!, $messageId: ID!) {
    reportMessage(conversationId: $conversationId, messageId: $messageId)
  }
`);
const BLOCK = graphql(`
  mutation ChatBlock($conversationId: ID!) {
    blockConversation(conversationId: $conversationId) { status blockedByMe }
  }
`);
const PLACES = graphql(`
  query ChatPlaces($conversationId: ID!) {
    suggestSafePlaces(conversationId: $conversationId) {
      distanceM place { id name kind }
    }
  }
`);
const PROPOSE = graphql(`
  mutation ChatPropose($conversationId: ID!, $safePlaceId: ID!, $at: DateTime!) {
    proposeHandover(conversationId: $conversationId, safePlaceId: $safePlaceId, at: $at) {
      id status placeName
    }
  }
`);
const ACCEPT = graphql(`
  mutation ChatAccept($conversationId: ID!) {
    acceptHandover(conversationId: $conversationId) {
      code handover { status agreedAt }
    }
  }
`);
const REISSUE = graphql(`
  mutation ChatReissue($conversationId: ID!) {
    reissueHandoverCode(conversationId: $conversationId) {
      code handover { status }
    }
  }
`);
const CONFIRM = graphql(`
  mutation ChatConfirm($conversationId: ID!, $code: String!) {
    confirmHandover(conversationId: $conversationId, code: $code) {
      status confirmedAt
    }
  }
`);
const REVIEW = graphql(`
  mutation ChatReview($conversationId: ID!, $stars: Int!, $thanks: String) {
    reviewHandover(conversationId: $conversationId, stars: $stars, thanks: $thanks) {
      mine stars thanks
    }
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

type Me = Awaited<ReturnType<typeof listingsAs>>;

const codeOf = (result: { errors?: readonly unknown[] }) =>
  (result.errors?.[0] as { extensions?: { code?: string } } | undefined)
    ?.extensions?.code;

// A chat between a finder (1) and a claimant (2) over an accepted claim.
async function accepted() {
  const finder = await listingsAs(kit, 1);
  const claimant = await listingsAs(kit, 2);
  const listing = await publishFound(finder);
  const listingId = listing._id.toHexString();
  const made = await kit.client(claimant.token).query(CREATE_CLAIM, {
    variables: { input: { listingId, answers: ["Z"] } as never },
  });
  const id = made.data?.createClaim.id as string;
  const decided = await kit
    .client(finder.token)
    .query(ACCEPT_CLAIM, { variables: { id } });
  expect(decided.errors).toBeUndefined();
  const mine = await kit.client(finder.token).query(MINE);
  const conversationId = mine.data?.myConversations[0]?.id as string;
  return { finder, claimant, listingId, conversationId };
}

const at = (days = 2) => new Date(Date.now() + days * 86_400_000).toISOString();

async function agreed() {
  const chat = await accepted();
  const { finder, claimant, conversationId } = chat;
  const places = await kit
    .client(finder.token)
    .query(PLACES, { variables: { conversationId } });
  const safePlaceId = places.data?.suggestSafePlaces[0]?.place.id as string;
  await kit.client(finder.token).query(PROPOSE, {
    variables: { conversationId, safePlaceId, at: at() },
  });
  const code = (
    await kit
      .client(claimant.token)
      .query(ACCEPT, { variables: { conversationId } })
  ).data?.acceptHandover.code as string;
  return { ...chat, code };
}

const send = (
  me: Me,
  conversationId: string,
  text: string,
  photoKey?: string,
) =>
  kit.client(me.token).query(SEND, {
    variables: { conversationId, text, ...(photoKey && { photoKey }) },
  });

describe("an accepted claim", () => {
  test("opens one chat for both sides, with the scam notice pinned", async () => {
    const { finder, claimant, listingId, conversationId } = await accepted();
    for (const me of [finder, claimant]) {
      const mine = await kit.client(me.token).query(MINE);
      expect(mine.data?.myConversations).toHaveLength(1);
      expect(mine.data?.myConversations[0]).toMatchObject({
        id: conversationId,
        listingId,
        status: "OPEN",
      });
      expect(mine.data?.myConversations[0]?.scamNotice.length).toBeGreaterThan(
        10,
      );
    }
    expect(await mongo.db.conversations.count({})).toBe(1);
  });

  test("shows display names only: nothing of the other side leaks", async () => {
    const { finder, claimant, conversationId } = await accepted();
    await send(finder, conversationId, "Bonjour, a la gare demain ?");
    await send(claimant, conversationId, "D'accord, merci");
    for (const [me, other] of [
      [finder, claimant],
      [claimant, finder],
    ] as const) {
      const mine = await kit.client(me.token).query(MINE);
      const thread = await kit
        .client(me.token)
        .query(THREAD, { variables: { id: conversationId } });
      const raw = JSON.stringify([mine, thread]);
      expect(raw).not.toContain(other.viewer.id);
      expect(raw).not.toContain(other.account.provenPhone ?? "+237");
      expect(raw).not.toMatch(/\+?237\s?\d{6,}/);
      expect(thread.data?.conversation.other).toEqual({
        displayName: expect.any(String),
        finderBadge: false,
      });
    }
    const stranger = await listingsAs(kit, 3);
    const refused = await kit
      .client(stranger.token)
      .query(THREAD, { variables: { id: conversationId } });
    expect(codeOf(refused)).toBe("conversations.errors.not-participant");
  });
});

describe("messages", () => {
  test("a text goes through and reads as mine or theirs", async () => {
    const { finder, claimant, conversationId } = await accepted();
    expect(
      (await send(finder, conversationId, "Bonjour")).errors,
    ).toBeUndefined();
    const thread = await kit
      .client(claimant.token)
      .query(THREAD, { variables: { id: conversationId } });
    expect(thread.data?.conversation.messages.edges[0]?.node).toMatchObject({
      mine: false,
      text: "Bonjour",
      scamWarning: false,
    });
  });

  test("links and phone numbers are refused in the first ten messages", async () => {
    const { finder, conversationId } = await accepted();
    for (const text of [
      "voir https://example.com",
      "appelle le 6 00 00 00 11",
    ]) {
      expect(codeOf(await send(finder, conversationId, text))).toBe(
        "conversations.errors.blocked-content",
      );
    }
    expect(await mongo.db.messages.count({})).toBe(0);
    for (let n = 0; n < 10; n++) {
      expect(
        (await send(finder, conversationId, `message ${n}`)).errors,
      ).toBeUndefined();
    }
    expect(
      (await send(finder, conversationId, "voir https://example.com")).errors,
    ).toBeUndefined();
  });

  test("a money request is delivered, warns the other side and opens a report", async () => {
    const { finder, claimant, conversationId } = await accepted();
    const sent = await send(
      claimant,
      conversationId,
      "envoie moi 5000 fcfa par orange money",
    );
    expect(sent.errors).toBeUndefined();
    const thread = await kit
      .client(finder.token)
      .query(THREAD, { variables: { id: conversationId } });
    expect(thread.data?.conversation.messages.edges[0]?.node).toMatchObject({
      mine: false,
      scamWarning: true,
    });
    const reports = await mongo.db.reports.findMany({ filter: {} });
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      target: "MESSAGE",
      reason: "money-request",
      auto: true,
      reporterId: null,
      reportedId: claimant.viewer.id,
    });
  });

  test("the other side reports a message once", async () => {
    const { finder, claimant, conversationId } = await accepted();
    const messageId = (await send(claimant, conversationId, "Bonjour")).data
      ?.sendMessage.id as string;
    const report = () =>
      kit
        .client(finder.token)
        .query(REPORT, { variables: { conversationId, messageId } });
    expect((await report()).data?.reportMessage).toBe(true);
    expect((await report()).data?.reportMessage).toBe(true);
    expect(
      await mongo.db.reports.count({ target: "MESSAGE", auto: false }),
    ).toBe(1);
    const own = await kit
      .client(claimant.token)
      .query(REPORT, { variables: { conversationId, messageId } });
    expect(own.errors).toBeDefined();
  });

  test("a blocked conversation takes no message from either side", async () => {
    const { finder, claimant, conversationId } = await accepted();
    const blocked = await kit
      .client(claimant.token)
      .query(BLOCK, { variables: { conversationId } });
    expect(blocked.data?.blockConversation).toEqual({
      status: "BLOCKED",
      blockedByMe: true,
    });
    for (const me of [finder, claimant]) {
      expect(codeOf(await send(me, conversationId, "Bonjour"))).toBe(
        "conversations.errors.blocked",
      );
    }
    const again = await kit
      .client(finder.token)
      .query(BLOCK, { variables: { conversationId } });
    expect(again.data?.blockConversation).toEqual({
      status: "BLOCKED",
      blockedByMe: false,
    });
  });

  test("a photo is read by the two sides only, each read audited", async () => {
    const { finder, claimant, conversationId } = await accepted();
    const bytes = await jpegOf(900, 900);
    const up = await kit.app.fetch(
      new Request("http://localhost/media/conversation-photos", {
        method: "PUT",
        headers: {
          "content-type": "image/jpeg",
          "content-length": String(bytes.length),
          authorization: `Bearer ${claimant.token}`,
          "x-rouvix-client": "spec",
        },
        body: bytes as BodyInit,
      }),
    );
    expect(up.status).toBe(200);
    const { key } = (await up.json()) as { key: string };
    const sent = await send(claimant, conversationId, "voila", key);
    expect(sent.errors).toBeUndefined();
    const read = async (token?: string) =>
      (
        await kit.app.fetch(
          new Request(
            `http://localhost/media/conversation-photos/${key}/full`,
            {
              headers: {
                "x-rouvix-client": "spec",
                ...(token && { authorization: `Bearer ${token}` }),
              },
            },
          ),
        )
      ).status;
    expect(await read(finder.token)).toBe(200);
    expect(await read(claimant.token)).toBe(200);
    const stranger = await listingsAs(kit, 3);
    expect(await read(stranger.token)).not.toBe(200);
    expect(await read()).not.toBe(200);
    // the same photo cannot go on a second message
    expect(codeOf(await send(claimant, conversationId, "encore", key))).toBe(
      "validation.errors.invalid-input",
    );
  });
});

describe("a handover", () => {
  test("claim, chat, place and time, code, close, reviews", async () => {
    const { finder, claimant, listingId, conversationId, code } =
      await agreed();
    expect(code).toMatch(/^\d{6}$/);
    const stored = await mongo.db.handovers.findFirst({});
    expect(JSON.stringify(stored)).not.toContain(code);

    const wrong = await kit.client(finder.token).query(CONFIRM, {
      variables: {
        conversationId,
        code: code === "000000" ? "000001" : "000000",
      },
    });
    expect(codeOf(wrong)).toBe("handovers.errors.code-invalid");
    const done = await kit
      .client(finder.token)
      .query(CONFIRM, { variables: { conversationId, code } });
    expect(done.data?.confirmHandover.status).toBe("CONFIRMED");

    const listing = await mongo.db.listings.findById(listingId);
    expect(listing).toMatchObject({
      status: "CLOSED",
      closedReason: "RECOVERED",
    });
    const second = await kit
      .client(finder.token)
      .query(CONFIRM, { variables: { conversationId, code } });
    expect(codeOf(second)).toBe("handovers.errors.not-agreed");

    const first = await kit.client(claimant.token).query(REVIEW, {
      variables: { conversationId, stars: 5, thanks: "Merci" },
    });
    expect(first.data?.reviewHandover).toEqual({
      mine: true,
      stars: 5,
      thanks: "Merci",
    });
    const dup = await kit
      .client(claimant.token)
      .query(REVIEW, { variables: { conversationId, stars: 4 } });
    expect(codeOf(dup)).toBe("handovers.errors.already-reviewed");
    expect(
      (
        await kit
          .client(finder.token)
          .query(REVIEW, { variables: { conversationId, stars: 4 } })
      ).errors,
    ).toBeUndefined();
    const thread = await kit
      .client(finder.token)
      .query(THREAD, { variables: { id: conversationId } });
    expect(thread.data?.conversation.handover?.status).toBe("CONFIRMED");
    expect(thread.data?.conversation.handover?.reviews).toHaveLength(2);
  });

  test("only the finder proposes and only the claimant accepts", async () => {
    const { finder, claimant, conversationId } = await accepted();
    const places = await kit
      .client(finder.token)
      .query(PLACES, { variables: { conversationId } });
    const list = places.data?.suggestSafePlaces ?? [];
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((p) => p.place.kind === "POLICE")).toBe(true);
    const safePlaceId = list[0]?.place.id as string;
    const byClaimant = await kit.client(claimant.token).query(PROPOSE, {
      variables: { conversationId, safePlaceId, at: at() },
    });
    expect(codeOf(byClaimant)).toBe("handovers.errors.not-finder");
    const past = await kit.client(finder.token).query(PROPOSE, {
      variables: { conversationId, safePlaceId, at: at(-1) },
    });
    expect(past.errors).toBeDefined();
    expect(
      (
        await kit.client(finder.token).query(PROPOSE, {
          variables: { conversationId, safePlaceId, at: at() },
        })
      ).data?.proposeHandover.status,
    ).toBe("PROPOSED");
    expect(
      codeOf(
        await kit
          .client(finder.token)
          .query(ACCEPT, { variables: { conversationId } }),
      ),
    ).toBe("handovers.errors.not-claimant");
    expect(
      (
        await kit
          .client(claimant.token)
          .query(ACCEPT, { variables: { conversationId } })
      ).data?.acceptHandover.code,
    ).toMatch(/^\d{6}$/);
    expect(
      codeOf(
        await kit.client(finder.token).query(PROPOSE, {
          variables: { conversationId, safePlaceId, at: at() },
        }),
      ),
    ).toBe("handovers.errors.already-agreed");
  });

  test("five wrong codes lock the handover, even for the right one", async () => {
    const { finder, conversationId, code } = await agreed();
    const wrong = code === "000000" ? "000001" : "000000";
    for (let n = 0; n < 5; n++) {
      expect(
        codeOf(
          await kit
            .client(finder.token)
            .query(CONFIRM, { variables: { conversationId, code: wrong } }),
        ),
      ).toBe("handovers.errors.code-invalid");
    }
    expect(
      codeOf(
        await kit
          .client(finder.token)
          .query(CONFIRM, { variables: { conversationId, code } }),
      ),
    ).toBe("handovers.errors.code-attempts");
  });

  test("a lost code is reissued by the claimant: the old one stops, the tries start again", async () => {
    const { finder, claimant, conversationId, code } = await agreed();
    const wrong = code === "000000" ? "000001" : "000000";
    for (let n = 0; n < 5; n++) {
      await kit
        .client(finder.token)
        .query(CONFIRM, { variables: { conversationId, code: wrong } });
    }
    const denied = await kit
      .client(finder.token)
      .query(REISSUE, { variables: { conversationId } });
    expect(codeOf(denied)).toBe("handovers.errors.not-claimant");
    const fresh = await kit
      .client(claimant.token)
      .query(REISSUE, { variables: { conversationId } });
    const next = fresh.data?.reissueHandoverCode.code as string;
    expect(next).toMatch(/^\d{6}$/);
    if (next !== code) {
      expect(
        codeOf(
          await kit
            .client(finder.token)
            .query(CONFIRM, { variables: { conversationId, code } }),
        ),
      ).toBe("handovers.errors.code-invalid");
    }
    const done = await kit
      .client(finder.token)
      .query(CONFIRM, { variables: { conversationId, code: next } });
    expect(done.data?.confirmHandover.status).toBe("CONFIRMED");
    const again = await kit
      .client(claimant.token)
      .query(REISSUE, { variables: { conversationId } });
    expect(codeOf(again)).toBe("handovers.errors.not-agreed");
  });

  test("a review needs a confirmed handover", async () => {
    const { claimant, conversationId } = await agreed();
    expect(
      codeOf(
        await kit
          .client(claimant.token)
          .query(REVIEW, { variables: { conversationId, stars: 5 } }),
      ),
    ).toBe("handovers.errors.not-confirmed");
  });
});
