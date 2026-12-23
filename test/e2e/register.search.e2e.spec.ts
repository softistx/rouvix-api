import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mongo } from "@/config/db";
import { type AuthApp, authApp } from "~/auth";
import { codeOf } from "~/codes";
import { clearDatabase, resetConfig } from "~/db";
import { graphql } from "~/generated/graphql";
import { listingsAs } from "~/listings";
import { registerOf } from "~/register";

// What an agent narrows the register by, and the counts of what waits for the
// organisation (spec §5.12).

const RECEIVE = graphql(`
  mutation RegSearchReceive($slug: String!, $input: RegisterIntakeInput!) {
    receiveRegisterItem(slug: $slug, input: $input) { id }
  }
`);
const SEARCH = graphql(`
  query RegSearch(
    $slug: String!
    $search: String
    $categoryKey: String
    $status: RegisterStatus
    $receivedAfter: Date
    $receivedBefore: Date
    $queue: RegisterQueue
    $first: Int
    $after: String
  ) {
    registerEntries(
      slug: $slug
      search: $search
      categoryKey: $categoryKey
      status: $status
      receivedAfter: $receivedAfter
      receivedBefore: $receivedBefore
      queue: $queue
      first: $first
      after: $after
    ) {
      totalCount
      pageInfo { endCursor }
      edges { node { number } }
    }
  }
`);
const QUEUES = graphql(`
  query RegSearchQueues($slug: String!) {
    organisationQueues(slug: $slug) {
      waitingClaimCount
      entriesWithWaitingClaimCount
      entriesDueForDestructionCount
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

const today = () => new Date().toISOString().slice(0, 10);

const ITEMS = [
  { title: "Portefeuille brun", receivedFrom: "Une passante" },
  { title: "Sac à dos bleu", description: "Trouvé près de l'église" },
  {
    title: "Appareil noir",
    categoryKey: "PHONE",
    receivedFrom: "Éloïse Martin",
  },
];

// An organisation whose register holds `ITEMS`, numbered 1 to 3.
async function shelf(slug: string, first = 1) {
  const org = await registerOf(kit, slug, first);
  const ids: string[] = [];
  for (const item of ITEMS) {
    const made = await kit.client(org.agent.token).query(RECEIVE, {
      variables: {
        slug,
        input: {
          foundAt: today(),
          categoryKey: "WALLET_BAG",
          photoKeys: [],
          ...item,
        },
      },
    });
    expect(made.errors).toBeUndefined();
    ids.push(made.data?.receiveRegisterItem.id as string);
  }
  const numbers = async (asked: Record<string, unknown>) => {
    const found = await kit
      .client(org.agent.token)
      .query(SEARCH, { variables: { slug, ...asked } });
    expect(found.errors).toBeUndefined();
    return found.data?.registerEntries.edges.map((e) => e.node.number);
  };
  return { ...org, ids, numbers };
}

describe("searching the register", () => {
  test("words in any order, inside a word, whatever the accents", async () => {
    const { numbers } = await shelf("mairie-douala");
    expect(await numbers({ search: "brun FEUILLE" })).toEqual([1]);
    expect(await numbers({ search: "eglise sac" })).toEqual([2]);
    expect(await numbers({ search: "artin eloise" })).toEqual([3]);
    expect(await numbers({ search: "passant" })).toEqual([1]);
    expect(await numbers({ search: "brun église" })).toEqual([]);
    expect(await numbers({ search: " ?! " })).toEqual([3, 2, 1]);
  });

  test("by part of the number and by the category's label", async () => {
    const { numbers, organisation, ids } = await shelf("mairie-douala");
    await mongo.db.registerEntries.raw.updateOne(
      { organisationId: organisation._id, number: 2 },
      { $set: { number: 4127 } },
    );
    expect(ids).toHaveLength(3);
    expect(await numbers({ search: "12" })).toEqual([4127]);
    const phone = await mongo.db.categories.findById("PHONE");
    for (const { text } of phone?.texts ?? []) {
      expect(await numbers({ search: text })).toEqual([3]);
    }
    expect(phone?.texts).toHaveLength(2);
    expect(await numbers({ categoryKey: "PHONE" })).toEqual([3]);
  });

  test("combined with status, days and paging, counted as narrowed", async () => {
    const { agent, slug, numbers } = await shelf("mairie-douala");
    const asked = {
      slug,
      search: "a",
      status: "STORED" as const,
      receivedAfter: today(),
      receivedBefore: today(),
      first: 2,
    };
    const page = await kit
      .client(agent.token)
      .query(SEARCH, { variables: asked });
    expect(page.data?.registerEntries.totalCount).toBe(3);
    const next = await kit.client(agent.token).query(SEARCH, {
      variables: {
        ...asked,
        after: page.data?.registerEntries.pageInfo.endCursor as string,
      },
    });
    expect(next.data?.registerEntries.edges.map((e) => e.node.number)).toEqual([
      1,
    ]);
    expect(await numbers({ status: "PUBLISHED", search: "a" })).toEqual([]);
    expect(await numbers({ receivedBefore: "2000-01-01" })).toEqual([]);
    const inverted = await kit.client(agent.token).query(SEARCH, {
      variables: {
        slug,
        receivedAfter: "2026-02-02",
        receivedBefore: "2026-02-01",
      },
    });
    expect(codeOf(inverted)).toBe("validation.errors.invalid-input");
  });

  test("another organisation's entries are never found", async () => {
    await shelf("mairie-douala");
    const other = await registerOf(kit, "mairie-yaounde", 11);
    const found = await kit
      .client(other.agent.token)
      .query(SEARCH, { variables: { slug: other.slug, search: "brun" } });
    expect(found.data?.registerEntries.totalCount).toBe(0);
  });
});

describe("organisationQueues", () => {
  test("counts the entries past the delay, of this organisation only", async () => {
    const { agent, slug, organisation } = await shelf("mairie-douala");
    const other = await shelf("mairie-yaounde", 11);
    await mongo.db.registerEntries.raw.updateMany(
      { organisationId: organisation._id, number: { $in: [1, 2] } },
      { $set: { receivedAt: new Date("2000-01-01T00:00:00Z") } },
    );
    const mine = await kit
      .client(agent.token)
      .query(QUEUES, { variables: { slug } });
    expect(mine.data?.organisationQueues).toEqual({
      waitingClaimCount: 0,
      entriesWithWaitingClaimCount: 0,
      entriesDueForDestructionCount: 2,
    });
    const theirs = await kit
      .client(other.agent.token)
      .query(QUEUES, { variables: { slug: other.slug } });
    expect(theirs.data?.organisationQueues.entriesDueForDestructionCount).toBe(
      0,
    );
  });

  test("a queue's list agrees with its count and combines", async () => {
    const { agent, slug, organisation, numbers } = await shelf("mairie-douala");
    const other = await shelf("mairie-yaounde", 11);
    await mongo.db.registerEntries.raw.updateMany(
      { number: { $in: [1, 2, 3] } },
      { $set: { receivedAt: new Date("2000-01-01T00:00:00Z") } },
    );
    await mongo.db.registerEntries.raw.updateOne(
      { organisationId: organisation._id, number: 2 },
      { $set: { receivedAt: new Date("1999-05-05T00:00:00Z") } },
    );
    await mongo.db.registerEntries.raw.updateOne(
      { organisationId: organisation._id, number: 3 },
      { $set: { status: "DESTROYED" } },
    );
    const queue = "DUE_FOR_DESTRUCTION";
    const counted = await kit
      .client(agent.token)
      .query(QUEUES, { variables: { slug } });
    expect(counted.data?.organisationQueues.entriesDueForDestructionCount).toBe(
      2,
    );
    expect(await numbers({ queue })).toEqual([2, 1]);
    expect(await numbers({ queue, status: "STORED" })).toEqual([2, 1]);
    expect(await numbers({ queue, status: "DESTROYED" })).toEqual([]);
    expect(await numbers({ queue, receivedBefore: "1999-12-31" })).toEqual([2]);
    expect(await numbers({ queue, search: "brun" })).toEqual([1]);
    expect(await numbers({ queue: "WAITING_CLAIM" })).toEqual([]);
    // Both registers number from 1 and were aged: each agent reads its own.
    expect(await other.numbers({ queue })).toEqual([3, 2, 1]);
  });

  test("is refused to anybody but an agent", async () => {
    const { slug } = await registerOf(kit, "mairie-douala");
    const stranger = await listingsAs(kit, 30);
    const anonymous = await kit.client().query(QUEUES, { variables: { slug } });
    expect(codeOf(anonymous)).toBe("auth.errors.unauthenticated");
    const outsider = await kit
      .client(stranger.token)
      .query(QUEUES, { variables: { slug } });
    expect(codeOf(outsider)).toBe(
      "organisations.errors.organisation-not-found",
    );
  });
});
