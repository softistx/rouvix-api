import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mongo } from "@/config/db";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase, resetConfig } from "~/db";
import { graphql } from "~/generated/graphql";
import { listingsAs } from "~/listings";
import { publishFound } from "~/search";

// Races on the handover: six parallel wrong codes make at most five
// comparisons, two confirms close the listing once, two reviews from one side
// leave one.

const CREATE_CLAIM = graphql(`
  mutation HRaceCreateClaim($input: CreateClaimInput!) {
    createClaim(input: $input) { id }
  }
`);
const ACCEPT_CLAIM = graphql(`
  mutation HRaceAcceptClaim($id: ID!) { acceptClaim(id: $id) { id } }
`);
const MINE = graphql(`query HRaceMine { myConversations { id } }`);
const PLACES = graphql(`
  query HRacePlaces($conversationId: ID!) {
    suggestSafePlaces(conversationId: $conversationId) { place { id } }
  }
`);
const PROPOSE = graphql(`
  mutation HRacePropose($conversationId: ID!, $safePlaceId: ID!, $at: DateTime!) {
    proposeHandover(conversationId: $conversationId, safePlaceId: $safePlaceId, at: $at) { id }
  }
`);
const ACCEPT = graphql(`
  mutation HRaceAccept($conversationId: ID!) {
    acceptHandover(conversationId: $conversationId) { code }
  }
`);
const CONFIRM = graphql(`
  mutation HRaceConfirm($conversationId: ID!, $code: String!) {
    confirmHandover(conversationId: $conversationId, code: $code) { status }
  }
`);
const REVIEW = graphql(`
  mutation HRaceReview($conversationId: ID!, $stars: Int!) {
    reviewHandover(conversationId: $conversationId, stars: $stars) { stars }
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

const codeOf = (result: { errors?: readonly unknown[] }) =>
  (result.errors?.[0] as { extensions?: { code?: string } } | undefined)
    ?.extensions?.code;

async function agreed() {
  const finder = await listingsAs(kit, 1);
  const claimant = await listingsAs(kit, 2);
  const listingId = (await publishFound(finder))._id.toHexString();
  const made = await kit.client(claimant.token).query(CREATE_CLAIM, {
    variables: { input: { listingId, answers: ["Z"] } as never },
  });
  await kit.client(finder.token).query(ACCEPT_CLAIM, {
    variables: { id: made.data?.createClaim.id as string },
  });
  const conversationId = (await kit.client(finder.token).query(MINE)).data
    ?.myConversations[0]?.id as string;
  const safePlaceId = (
    await kit
      .client(finder.token)
      .query(PLACES, { variables: { conversationId } })
  ).data?.suggestSafePlaces[0]?.place.id as string;
  await kit.client(finder.token).query(PROPOSE, {
    variables: {
      conversationId,
      safePlaceId,
      at: new Date(Date.now() + 86_400_000).toISOString(),
    },
  });
  const code = (
    await kit
      .client(claimant.token)
      .query(ACCEPT, { variables: { conversationId } })
  ).data?.acceptHandover.code as string;
  return { finder, claimant, conversationId, code };
}

describe("handover races", () => {
  test("six parallel wrong codes make at most five comparisons", async () => {
    const { finder, conversationId, code } = await agreed();
    const wrong = code === "000000" ? "000001" : "000000";
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        kit
          .client(finder.token)
          .query(CONFIRM, { variables: { conversationId, code: wrong } }),
      ),
    );
    const codes = results.map(codeOf);
    expect(
      codes.filter((c) => c === "handovers.errors.code-invalid"),
    ).toHaveLength(5);
    expect(
      codes.filter((c) => c === "handovers.errors.code-attempts"),
    ).toHaveLength(1);
  });

  test("two confirms with the right code close it once", async () => {
    const { finder, conversationId, code } = await agreed();
    const results = await Promise.all(
      [0, 1].map(() =>
        kit
          .client(finder.token)
          .query(CONFIRM, { variables: { conversationId, code } }),
      ),
    );
    expect(results.filter((r) => r.errors === undefined)).toHaveLength(1);
    expect(results.map(codeOf).filter(Boolean)).toEqual([
      "handovers.errors.not-agreed",
    ]);
    expect(await mongo.db.handovers.count({ status: "CONFIRMED" })).toBe(1);
  });

  test("two reviews from one side leave one", async () => {
    const { finder, claimant, conversationId, code } = await agreed();
    await kit
      .client(finder.token)
      .query(CONFIRM, { variables: { conversationId, code } });
    const results = await Promise.all(
      [5, 4].map((stars) =>
        kit
          .client(claimant.token)
          .query(REVIEW, { variables: { conversationId, stars } }),
      ),
    );
    expect(results.filter((r) => r.errors === undefined)).toHaveLength(1);
    expect(results.map(codeOf).filter(Boolean)).toEqual([
      "handovers.errors.already-reviewed",
    ]);
    expect(await mongo.db.reviews.count({})).toBe(1);
  });
});
