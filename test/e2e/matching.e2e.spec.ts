import { beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mongo } from "@/config/db";
import { noEmbedder } from "@/embedder";
import { type AuthApp, authApp } from "~/auth";
import { codeOf } from "~/codes";
import { clearDatabase, resetConfig } from "~/db";
import { graphql } from "~/generated/graphql";
import { foundContent, listingsAs, lostContent } from "~/listings";
import { daysAgo, douala } from "~/search";

// Matching (spec §5.7, §6): the job after a publish and an edit, the score, the
// notices of both sides, the dismissals, the settings. The Ollama of the kit
// is `@softistx/ai-testing`'s fake embedder, the clock the kit's.

const MATCHES_QUERY = graphql(`
  query MatchesFor($listingId: ID!) {
    matchesFor(listingId: $listingId) {
      id
      listingId
      score
      reasons
      status
      createdAt
      listing { id kind title place { label point { latitude longitude } } }
    }
  }
`);

const MATCH_COUNT_QUERY = graphql(`
  query MyListingMatchCounts {
    myListings { edges { node { id matchCount } } }
  }
`);

const DISMISS_MUTATION = graphql(`
  mutation DismissMatch($id: ID!) {
    dismissMatch(id: $id) { id status }
  }
`);

const SEEN_MUTATION = graphql(`
  mutation MarkMatchSeen($id: ID!) {
    markMatchSeen(id: $id) { id status }
  }
`);

const SETTINGS_QUERY = graphql(`
  query MatchingSettingsQuery {
    matchingSettings { threshold textWeight distanceWeight dateWeight attributesWeight }
  }
`);

const UPDATE_SETTINGS_MUTATION = graphql(`
  mutation UpdateMatchingSettings($input: UpdateMatchingSettingsInput!) {
    updateMatchingSettings(input: $input) {
      threshold textWeight distanceWeight dateWeight attributesWeight
    }
  }
`);

const NOTICES_QUERY = graphql(`
  query MatchNotices {
    notifications { totalCount edges { node { kind listingId } } }
  }
`);

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});

type Me = Awaited<ReturnType<typeof listingsAs>>;

// The same words on both sides: the fake embedder gives equal texts equal
// vectors and unrelated texts none in common.
const TEXT = { title: "Téléphone noir", description: "Près du marché" };
const declare = async (
  me: Me,
  kind: "LOST" | "FOUND",
  over: Parameters<typeof lostContent>[0] = {},
) => {
  const content =
    kind === "LOST"
      ? lostContent({ ...TEXT, ...over })
      : foundContent({
          ...TEXT,
          categoryKey: "PHONE",
          attributes: {
            colours: ["noir"],
            brand: "Marque d'essai",
            marks: null,
          },
          questions: [{ prompt: "Quelle coque ?", answer: "bleue" }],
          place: {
            label: "Marché de test, Douala",
            point: douala(0.002, 0.001),
            keptAt: "WITH_FINDER",
          },
          ...over,
        });
  const listing = await me.listings.declare(
    me.viewer,
    { ...content, kind, publish: true },
    null,
  );
  await kit.auth.background.settled();
  return listing._id.toHexString();
};

const matchesOf = async (me: Me, listingId: string) => {
  const result = await kit.client(me.token).query(MATCHES_QUERY, {
    variables: { listingId },
  });
  expect(result.errors).toBeUndefined();
  return result.data?.matchesFor ?? [];
};

const noticesOf = async (me: Me) =>
  (
    (await kit.client(me.token).query(NOTICES_QUERY)).data?.notifications
      .edges ?? []
  ).map((edge) => edge.node);

const countsOf = async (me: Me) => {
  const result = await kit.client(me.token).query(MATCH_COUNT_QUERY);
  expect(result.errors).toBeUndefined();
  return result.data?.myListings.edges.map((e) => e.node.matchCount);
};

describe("a lost and a found listing that fit", () => {
  test("make one match both sides read, and both are told of their own listing", async () => {
    const owner = await listingsAs(kit, 1);
    const finder = await listingsAs(kit, 2);
    const lostId = await declare(owner, "LOST");
    const foundId = await declare(finder, "FOUND");

    const [mine] = await matchesOf(owner, lostId);
    expect(mine).toMatchObject({
      listingId: lostId,
      status: "NEW",
      listing: { id: foundId, kind: "FOUND" },
    });
    expect(mine?.score).toBeGreaterThanOrEqual(0.6);
    expect(mine?.reasons).toContain("CATEGORY");
    const [theirs] = await matchesOf(finder, foundId);
    expect(theirs?.listing.id).toBe(lostId);
    expect(theirs?.id).toBe(mine?.id as string);

    expect(await noticesOf(owner)).toEqual([
      { kind: "MATCH", listingId: lostId },
    ]);
    expect(await noticesOf(finder)).toEqual([
      { kind: "MATCH", listingId: foundId },
    ]);
  });

  test("the order of publication does not matter", async () => {
    const owner = await listingsAs(kit, 1);
    const finder = await listingsAs(kit, 2);
    const foundId = await declare(finder, "FOUND");
    const lostId = await declare(owner, "LOST");
    expect(await matchesOf(owner, lostId)).toHaveLength(1);
    expect(await matchesOf(finder, foundId)).toHaveLength(1);
  });

  test("without any Ollama the text and the structure still match", async () => {
    const owner = await listingsAs(kit, 1, { embedder: noEmbedder });
    const finder = await listingsAs(kit, 2, { embedder: noEmbedder });
    const lostId = await declare(owner, "LOST");
    await declare(finder, "FOUND");
    expect(kit.ollama.adapter.calls).toEqual([]);
    expect(await matchesOf(owner, lostId)).toHaveLength(1);
  });
});

describe("a notice that fails", () => {
  test("skips nobody else, leaves the pair untold, and the rerun tells the one missed", async () => {
    const owner = await listingsAs(kit, 1);
    const finder = await listingsAs(kit, 2);
    const lostId = await declare(owner, "LOST");
    const real = finder.services.notifier.notify.bind(finder.services.notifier);
    const notify = spyOn(finder.services.notifier, "notify").mockImplementation(
      (accountId, event) =>
        accountId === owner.viewer.id
          ? Promise.reject(new Error("push down"))
          : real(accountId, event),
    );
    const log = spyOn(console, "error").mockImplementation(() => undefined);
    const foundId = await declare(finder, "FOUND");
    expect(log.mock.calls.flat().join("\n")).toContain("pair not told");
    log.mockRestore();
    // The finder was told, the owner was not, and the pair is still untold.
    expect(await noticesOf(finder)).toHaveLength(1);
    expect(await noticesOf(owner)).toEqual([]);
    const pair = await mongo.db.matches.raw.findOne({});
    expect(pair?.notifiedAt).toBeNull();
    notify.mockRestore();
    await finder.services.matching.run(foundId);
    expect(await noticesOf(owner)).toEqual([
      { kind: "MATCH", listingId: lostId },
    ]);
    expect((await mongo.db.matches.raw.findOne({}))?.notifiedAt).toBeInstanceOf(
      Date,
    );
    // Told: a further run tells nobody.
    await finder.services.matching.run(foundId);
    expect(await noticesOf(owner)).toHaveLength(1);
  });
});

describe("idempotence", () => {
  test("an edit, or a second run, makes no second match and no second notice", async () => {
    const owner = await listingsAs(kit, 1);
    const finder = await listingsAs(kit, 2);
    const lostId = await declare(owner, "LOST");
    const foundId = await declare(finder, "FOUND");
    const found = await finder.listings.find(foundId);
    await finder.listings.update(
      finder.viewer,
      foundId,
      {
        countryCode: "CM",
        categoryKey: "PHONE",
        title: "Téléphone noir",
        description: "Près du marché, étui bleu",
        attributes: { colours: ["noir"], brand: "Marque d'essai", marks: null },
        photoKeys: [],
        place: {
          label: "Marché de test",
          point: douala(0.002, 0.001),
          keptAt: "WITH_FINDER",
        },
        date: found?.date.toISOString().slice(0, 10) ?? "",
        questions: [{ prompt: "Quelle coque ?", answer: "bleue" }],
      },
      found?.version ?? 0,
      false,
    );
    await kit.auth.background.settled();
    await finder.services.matching.run(foundId);
    await owner.services.matching.run(lostId);
    expect(await matchesOf(owner, lostId)).toHaveLength(1);
    expect(await noticesOf(owner)).toHaveLength(1);
    expect(await noticesOf(finder)).toHaveLength(1);
  });

  test("a listing that is not open is not matched", async () => {
    const owner = await listingsAs(kit, 1);
    const finder = await listingsAs(kit, 2);
    const lostId = await declare(owner, "LOST");
    const draft = await finder.listings.declare(
      finder.viewer,
      {
        ...foundContent({
          categoryKey: "PHONE",
          place: { label: "x", point: douala(), keptAt: "WITH_FINDER" },
        }),
        kind: "FOUND",
        publish: false,
      },
      null,
    );
    await finder.services.matching.run(draft._id.toHexString());
    expect(await matchesOf(owner, lostId)).toEqual([]);
  });
});

describe("what does not match", () => {
  test("another category, country, place or a found date before the loss", async () => {
    const owner = await listingsAs(kit, 1);
    const finder = await listingsAs(kit, 2);
    const lostId = await declare(owner, "LOST");
    await declare(finder, "FOUND", { categoryKey: "KEYS" });
    await declare(finder, "FOUND", {
      place: {
        label: "Yaoundé",
        point: { latitude: 3.848, longitude: 11.502 },
        keptAt: "WITH_FINDER",
      },
    });
    await declare(finder, "FOUND", { date: daysAgo(10) });
    expect(await matchesOf(owner, lostId)).toEqual([]);
    expect(await noticesOf(owner)).toEqual([]);
  });

  test("a pair whose score stays under the threshold", async () => {
    const owner = await listingsAs(kit, 1);
    const finder = await listingsAs(kit, 2);
    const lostId = await declare(owner, "LOST");
    await declare(finder, "FOUND", {
      title: "Étui rouge",
      description: "sur un banc",
      attributes: { colours: ["rouge"], brand: "Autre", marks: "rayure" },
      place: { label: "Loin", point: douala(0.017, 0), keptAt: "WITH_FINDER" },
      date: daysAgo(-0),
    });
    // 1.9 km away: in reach, but text, colour and brand disagree.
    const matches = await matchesOf(owner, lostId);
    expect(matches).toEqual([]);
  });

  test("a person never matches their own listings", async () => {
    const me = await listingsAs(kit, 1);
    const lostId = await declare(me, "LOST");
    await declare(me, "FOUND");
    expect(await matchesOf(me, lostId)).toEqual([]);
  });
});

describe("dismissing and reading", () => {
  test("a side dismisses for itself; the other keeps the match", async () => {
    const owner = await listingsAs(kit, 1);
    const finder = await listingsAs(kit, 2);
    const stranger = await listingsAs(kit, 3);
    const lostId = await declare(owner, "LOST");
    const foundId = await declare(finder, "FOUND");
    const [match] = await matchesOf(owner, lostId);
    const id = match?.id as string;

    const seen = await kit
      .client(owner.token)
      .query(SEEN_MUTATION, { variables: { id } });
    expect(seen.data?.markMatchSeen.status).toBe("SEEN");
    expect(
      codeOf(
        await kit
          .client(stranger.token)
          .query(DISMISS_MUTATION, { variables: { id } }),
      ),
    ).toBe("matching.errors.match-not-found");

    const dismissed = await kit
      .client(owner.token)
      .query(DISMISS_MUTATION, { variables: { id } });
    expect(dismissed.data?.dismissMatch.status).toBe("DISMISSED");
    expect(await matchesOf(owner, lostId)).toEqual([]);
    expect(await countsOf(owner)).toEqual([0]);
    expect(await countsOf(finder)).toEqual([1]);
    const [other] = await matchesOf(finder, foundId);
    expect(other?.status).toBe("NEW");
    // Reading a dismissed match does not bring it back.
    const again = await kit
      .client(owner.token)
      .query(SEEN_MUTATION, { variables: { id } });
    expect(again.data?.markMatchSeen.status).toBe("DISMISSED");
  });

  test("matchesFor is the author's: a stranger, a visitor and an unknown id are refused", async () => {
    const owner = await listingsAs(kit, 1);
    const stranger = await listingsAs(kit, 2);
    const lostId = await declare(owner, "LOST");
    const ask = (token: string | undefined, listingId: string) =>
      kit.client(token).query(MATCHES_QUERY, { variables: { listingId } });
    expect(codeOf(await ask(undefined, lostId))).toBe(
      "auth.errors.unauthenticated",
    );
    expect(codeOf(await ask(stranger.token, lostId))).toBe(
      "listings.errors.listing-not-found",
    );
    expect(codeOf(await ask(owner.token, "nope"))).toBe(
      "listings.errors.listing-not-found",
    );
    expect(
      codeOf(
        await kit
          .client(undefined)
          .query(DISMISS_MUTATION, { variables: { id: "x" } }),
      ),
    ).toBe("auth.errors.unauthenticated");
    expect(
      codeOf(
        await kit
          .client(owner.token)
          .query(DISMISS_MUTATION, { variables: { id: "x" } }),
      ),
    ).toBe("matching.errors.match-not-found");
  });

  test("a match whose other listing closed is no longer listed", async () => {
    const owner = await listingsAs(kit, 1);
    const finder = await listingsAs(kit, 2);
    const lostId = await declare(owner, "LOST");
    const foundId = await declare(finder, "FOUND");
    await finder.listings.close(finder.viewer, foundId, "OTHER");
    expect(await matchesOf(owner, lostId)).toEqual([]);
  });
});

describe("the settings", () => {
  const input = {
    threshold: 1,
    textWeight: 0.4,
    distanceWeight: 0.25,
    dateWeight: 0.15,
    attributesWeight: 0.2,
  };

  test("only the platform admin reads and tunes them", async () => {
    const user = await listingsAs(kit, 1);
    expect(codeOf(await kit.client().query(SETTINGS_QUERY))).toBe(
      "auth.errors.unauthenticated",
    );
    expect(codeOf(await kit.client(user.token).query(SETTINGS_QUERY))).toBe(
      "auth.errors.forbidden",
    );
    expect(
      codeOf(
        await kit
          .client(user.token)
          .query(UPDATE_SETTINGS_MUTATION, { variables: { input } }),
      ),
    ).toBe("auth.errors.forbidden");
  });

  test("the defaults, a tuning that holds, and one that is refused", async () => {
    const { PLATFORM } = await import("@/auth/access");
    const admin = await listingsAs(kit, 9);
    await kit.auth.permissions.grant(PLATFORM, "admins", {
      type: "user",
      id: admin.account.id,
    });
    const client = kit.client(admin.token);
    expect((await client.query(SETTINGS_QUERY)).data?.matchingSettings).toEqual(
      {
        threshold: 0.6,
        textWeight: 0.4,
        distanceWeight: 0.25,
        dateWeight: 0.15,
        attributesWeight: 0.2,
      },
    );
    const refused = await client.query(UPDATE_SETTINGS_MUTATION, {
      variables: { input: { ...input, textWeight: 0.9 } },
    });
    expect(codeOf(refused)).toBe("validation.errors.invalid-input");
    // A threshold of 1 keeps every pair but a perfect one out.
    await client.query(UPDATE_SETTINGS_MUTATION, { variables: { input } });
    expect(
      (await client.query(SETTINGS_QUERY)).data?.matchingSettings.threshold,
    ).toBe(1);
    const owner = await listingsAs(kit, 1);
    const finder = await listingsAs(kit, 2);
    const lostId = await declare(owner, "LOST");
    await declare(finder, "FOUND", {
      title: "Un autre objet",
      description: "autre",
    });
    expect(await matchesOf(owner, lostId)).toEqual([]);
  });
});
