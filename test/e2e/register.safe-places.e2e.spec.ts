import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { type AuthApp, authApp } from "~/auth";
import { codeOf } from "~/codes";
import { clearDatabase, resetConfig } from "~/db";
import { graphql } from "~/generated/graphql";
import { listingsAs } from "~/listings";
import { registerOf, SHELF, verify } from "~/register";
import { publishFound } from "~/search";

// A verified organisation that flags itself a safe place is offered with the
// police stations for a handover; an unverified one never is (spec §5.12).

const SET_SAFE_PLACE = graphql(`
  mutation SafePlaceSet($slug: String!, $safe: Boolean!) {
    setSafePlace(slug: $slug, safe: $safe) { isSafePlace }
  }
`);
const CREATE_CLAIM = graphql(`
  mutation SafePlaceClaim($input: CreateClaimInput!) { createClaim(input: $input) { id } }
`);
const ACCEPT_CLAIM = graphql(`
  mutation SafePlaceAccept($id: ID!) { acceptClaim(id: $id) { id } }
`);
const MINE = graphql(`
  query SafePlaceMine { myConversations { id } }
`);
const PLACES = graphql(`
  query SafePlacePlaces($conversationId: ID!) {
    suggestSafePlaces(conversationId: $conversationId) {
      distanceM place { id name kind }
    }
  }
`);
const PUBLIC_PAGE = graphql(`
  query SafePlacePage($slug: String!) {
    organisationBySlug(slug: $slug) { verified isSafePlace }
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

// A conversation over a found item kept in Douala: the suggested places.
async function suggested() {
  const finder = await listingsAs(kit, 40);
  const claimant = await listingsAs(kit, 41);
  const listing = await publishFound(finder, {
    place: { label: "Marché, Douala", point: SHELF, keptAt: "WITH_FINDER" },
  });
  const claim = await kit.client(claimant.token).query(CREATE_CLAIM, {
    variables: {
      input: { listingId: listing._id.toHexString(), answers: ["Z"] } as never,
    },
  });
  await kit.client(finder.token).query(ACCEPT_CLAIM, {
    variables: { id: claim.data?.createClaim.id as string },
  });
  const conversationId = (await kit.client(finder.token).query(MINE)).data
    ?.myConversations[0]?.id as string;
  return async () =>
    (
      await kit
        .client(finder.token)
        .query(PLACES, { variables: { conversationId } })
    ).data?.suggestSafePlaces.map((s) => s.place.name) ?? [];
}

describe("a partner organisation as a safe place", () => {
  test("only a verified organisation that flagged itself is suggested, and only while it is", async () => {
    const { admin, organisation, slug } = await registerOf(kit, "poste-douala");
    const names = await suggested();
    expect(await names()).not.toContain(organisation.name);

    // Not verified: the badge comes first.
    const early = await kit
      .client(admin.token)
      .query(SET_SAFE_PLACE, { variables: { slug, safe: true } });
    expect(codeOf(early)).toBe("organisations.errors.not-verified");
    expect(await names()).not.toContain(organisation.name);

    await verify(organisation._id);
    const on = await kit
      .client(admin.token)
      .query(SET_SAFE_PLACE, { variables: { slug, safe: true } });
    expect(on.errors).toBeUndefined();
    expect(await names()).toContain(organisation.name);
    const page = await kit.client().query(PUBLIC_PAGE, { variables: { slug } });
    expect(page.data?.organisationBySlug).toEqual({
      verified: true,
      isSafePlace: true,
    });

    const off = await kit
      .client(admin.token)
      .query(SET_SAFE_PLACE, { variables: { slug, safe: false } });
    expect(off.errors).toBeUndefined();
    expect(await names()).not.toContain(organisation.name);
  });

  test("an agent may not flag the organisation", async () => {
    const { agent, organisation, slug } = await registerOf(kit, "poste-douala");
    await verify(organisation._id);
    const refused = await kit
      .client(agent.token)
      .query(SET_SAFE_PLACE, { variables: { slug, safe: true } });
    expect(codeOf(refused)).toBe("auth.errors.forbidden");
  });
});
