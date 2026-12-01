import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { type AuthApp, authApp } from "~/auth";
import { codeOf } from "~/codes";
import { clearDatabase, resetConfig } from "~/db";
import { graphql } from "~/generated/graphql";
import { jpegOf } from "~/images";
import { listingsAs } from "~/listings";
import { registerOf, uploadDocument } from "~/register";

// An organisation's register, its verification request and its public page,
// through the real janus (spec §5.12).

const UPDATE_ORGANISATION = graphql(`
  mutation RegisterUpdateOrganisation($slug: String!, $input: UpdateOrganisationInput!, $version: Int!) {
    updateOrganisation(slug: $slug, input: $input, version: $version) {
      version address hours point { latitude longitude }
    }
  }
`);
const RECEIVE = graphql(`
  mutation RegisterReceive($slug: String!, $input: RegisterIntakeInput!) {
    receiveRegisterItem(slug: $slug, input: $input) {
      id number status version events { type }
    }
  }
`);
const PUBLISH = graphql(`
  mutation RegisterPublish($slug: String!, $id: ID!, $input: RegisterPublishInput!) {
    publishRegisterEntry(slug: $slug, id: $id, input: $input) {
      id status listingId
    }
  }
`);
const ENTRIES = graphql(`
  query RegisterEntries($slug: String!) {
    registerEntries(slug: $slug) {
      totalCount
      edges { node { number title status } }
    }
  }
`);
const ENTRY = graphql(`
  query RegisterEntryOf($slug: String!, $id: ID!) {
    registerEntry(slug: $slug, id: $id) { id title }
  }
`);
const REQUEST_VERIFICATION = graphql(`
  mutation RegisterRequestVerification($slug: String!, $documents: [String!]!) {
    requestVerification(slug: $slug, documents: $documents) {
      verificationStatus verifiedAt
    }
  }
`);
const PUBLIC_PAGE = graphql(`
  query RegisterPublicPage($slug: String!) {
    organisationBySlug(slug: $slug) {
      slug name city verified address hours isSafePlace
      point { latitude longitude }
      items { totalCount edges { node { id title } } }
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

const intake = (title: string) => ({
  foundAt: new Date().toISOString().slice(0, 10),
  categoryKey: "WALLET_BAG",
  title,
  receivedFrom: "Un passant",
  photoKeys: [] as string[],
  storage: { shelf: "A", box: "3" },
});
const publishing = {
  attributes: { colours: ["brun"], brand: null, marks: "une initiale" },
  questions: [{ prompt: "Quelle initiale est brodée ?", answer: "Z" }],
};

describe("register, verification request, public page", () => {
  test("an agent registers and publishes; the page shows it", async () => {
    const { admin, agent, slug, organisation } = await registerOf(
      kit,
      "mairie-douala",
    );

    // The administrator states the public profile under the version.
    const updated = await kit.client(admin.token).query(UPDATE_ORGANISATION, {
      variables: {
        slug,
        version: organisation.version,
        input: {
          address: "Rue du Marché, Douala",
          hours: "Lundi au vendredi, 8h-16h",
          point: { latitude: 4.05123, longitude: 9.70456 },
        },
      },
    });
    expect(updated.errors).toBeUndefined();

    // The agent receives two items, numbered in order, then publishes one.
    const first = await kit.client(agent.token).query(RECEIVE, {
      variables: { slug, input: intake("Portefeuille brun") },
    });
    const second = await kit
      .client(agent.token)
      .query(RECEIVE, { variables: { slug, input: intake("Sac à dos bleu") } });
    expect(first.data?.receiveRegisterItem).toMatchObject({
      number: 1,
      status: "STORED",
      events: [{ type: "RECEIVED" }],
    });
    expect(second.data?.receiveRegisterItem.number).toBe(2);
    const id = first.data?.receiveRegisterItem.id as string;
    const published = await kit
      .client(agent.token)
      .query(PUBLISH, { variables: { slug, id, input: publishing } });
    expect(published.errors).toBeUndefined();
    expect(published.data?.publishRegisterEntry.status).toBe("PUBLISHED");

    const entries = await kit
      .client(agent.token)
      .query(ENTRIES, { variables: { slug } });
    expect(entries.data?.registerEntries.totalCount).toBe(2);

    // Anybody reads the public page: the open item, no badge yet.
    const page = await kit.client().query(PUBLIC_PAGE, { variables: { slug } });
    expect(page.errors).toBeUndefined();
    expect(page.data?.organisationBySlug).toMatchObject({
      slug,
      verified: false,
      address: "Rue du Marché, Douala",
      isSafePlace: false,
    });
    expect(page.data?.organisationBySlug.items.totalCount).toBe(1);
    expect(page.data?.organisationBySlug.items.edges[0]?.node.title).toBe(
      "Portefeuille brun",
    );
  });

  test("the administrator asks for the badge with a private document", async () => {
    const { admin, agent, slug } = await registerOf(kit, "mairie-douala");
    const bytes = await jpegOf(1200, 900);
    const document = await uploadDocument(kit, admin.token, bytes);
    expect(document.status).toBe(200);
    const asked = await kit.client(admin.token).query(REQUEST_VERIFICATION, {
      variables: { slug, documents: [document.key] },
    });
    expect(asked.errors).toBeUndefined();
    expect(asked.data?.requestVerification).toMatchObject({
      verificationStatus: "REQUESTED",
      verifiedAt: null,
    });
    const again = await kit.client(admin.token).query(REQUEST_VERIFICATION, {
      variables: { slug, documents: [document.key] },
    });
    expect(codeOf(again)).toBe("organisations.errors.verification-pending");

    // An agent is not an administrator.
    const refused = await kit.client(agent.token).query(REQUEST_VERIFICATION, {
      variables: { slug, documents: [document.key] },
    });
    expect(codeOf(refused)).toBe("auth.errors.forbidden");

    // Still not verified for the public: the moderator decides (a later slice).
    const after = await kit
      .client()
      .query(PUBLIC_PAGE, { variables: { slug } });
    expect(after.data?.organisationBySlug.verified).toBe(false);
  });

  test("another organisation's agent finds no entry of this register", async () => {
    const mine = await registerOf(kit, "mairie-douala", 1);
    const other = await registerOf(kit, "mairie-yaounde", 11);
    const made = await kit.client(mine.agent.token).query(RECEIVE, {
      variables: { slug: mine.slug, input: intake("Portefeuille brun") },
    });
    const id = made.data?.receiveRegisterItem.id as string;

    // The same entry id, under the other organisation's slug and under its own.
    const asOther = await kit
      .client(other.agent.token)
      .query(ENTRY, { variables: { slug: other.slug, id } });
    expect(codeOf(asOther)).toBe("register.errors.entry-not-found");
    const reaching = await kit
      .client(other.agent.token)
      .query(ENTRY, { variables: { slug: mine.slug, id } });
    expect(reaching.errors).toBeDefined();
    expect(reaching.data).toBeNull();
    const listed = await kit
      .client(other.agent.token)
      .query(ENTRIES, { variables: { slug: other.slug } });
    expect(listed.data?.registerEntries.totalCount).toBe(0);
    const published = await kit.client(other.agent.token).query(PUBLISH, {
      variables: { slug: other.slug, id, input: publishing },
    });
    expect(codeOf(published)).toBe("register.errors.entry-not-found");
  });

  test("nobody anonymous writes or reads the register", async () => {
    const { slug } = await registerOf(kit, "mairie-douala");
    const stranger = await listingsAs(kit, 30);
    const anonymous = await kit
      .client()
      .query(RECEIVE, { variables: { slug, input: intake("Portefeuille") } });
    expect(anonymous.errors).toBeDefined();
    const outsider = await kit
      .client(stranger.token)
      .query(ENTRIES, { variables: { slug } });
    expect(outsider.errors).toBeDefined();
    expect(outsider.data).toBeNull();
  });
});
