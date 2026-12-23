import { beforeEach, describe, expect, test } from "bun:test";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase, resetConfig } from "~/db";
import { graphql } from "~/generated/graphql";
import { documentContent, listingsAs, lostContent, photoOf } from "~/listings";
import { FAKE_CNI, fakeCniLines } from "~/ocr";

// An ID document matches on its keyed number hash and the masked fields only
// (spec §4.2, §6, §8; AGENTS.md "Masked by default"). Both sides are told, and
// nothing a match, a notice or an alert returns holds what the OCR read.

const MATCHES_QUERY = graphql(`
  query MatchesForDocument($listingId: ID!) {
    matchesFor(listingId: $listingId) {
      id
      listingId
      score
      reasons
      status
      listing {
        id kind documentType title description maskedNumber holderHint
        photoKeys blurredPhotoKeys status
        place { label city radiusM keptAt point { latitude longitude } }
      }
    }
  }
`);

const NOTICES_QUERY = graphql(`
  query DocumentNotices {
    notices { edges { node { id type title body href readAt createdAt } } }
  }
`);

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});

type Me = Awaited<ReturnType<typeof listingsAs>>;

async function declareCni(
  me: Me,
  kind: "LOST" | "FOUND",
  number: string,
  over: Parameters<typeof lostContent>[0] = {},
) {
  kit.ocr.answer(fakeCniLines(number));
  const key = await photoOf(kit, me.token);
  const content =
    kind === "LOST"
      ? lostContent({
          categoryKey: "DOCUMENT",
          documentType: "CNI",
          title: "CNI perdue",
          photoKeys: [key],
          ...over,
        })
      : documentContent({ photoKeys: [key], ...over });
  const listing = await me.listings.declare(
    me.viewer,
    { ...content, kind, publish: true },
    null,
  );
  await kit.auth.background.settled();
  return listing._id.toHexString();
}

const farAndLate = {
  date: new Date(Date.now() - 20 * 86_400_000).toISOString().slice(0, 10),
};

describe("a lost and a found ID document", () => {
  test("with the same number match at 1, wherever and whenever they were found", async () => {
    const owner = await listingsAs(kit, 1);
    const finder = await listingsAs(kit, 2);
    const lostId = await declareCni(owner, "LOST", FAKE_CNI.number);
    const foundId = await declareCni(finder, "FOUND", FAKE_CNI.number);
    const [match] =
      (
        await kit
          .client(owner.token)
          .query(MATCHES_QUERY, { variables: { listingId: lostId } })
      ).data?.matchesFor ?? [];
    expect(match).toMatchObject({
      listingId: lostId,
      score: 1,
      reasons: ["ID_NUMBER", "CATEGORY"],
      listing: {
        id: foundId,
        documentType: "CNI",
        title: null,
        description: null,
        maskedNumber: "99••••••••",
        holderHint: "Jean E.",
      },
    });
    const notices = (await kit.client(finder.token).query(NOTICES_QUERY)).data
      ?.notices.edges;
    expect(notices?.map((e) => e.node.href)).toEqual([`/items/${foundId}`]);
  });

  test("with another number, in another place or a day apart, do not match on the number", async () => {
    const owner = await listingsAs(kit, 1);
    const finder = await listingsAs(kit, 2);
    const lostId = await declareCni(owner, "LOST", FAKE_CNI.number);
    // Yaoundé, twenty days ago: no candidate by place and date either.
    await declareCni(finder, "FOUND", "1234567890", farAndLate);
    const result = await kit
      .client(owner.token)
      .query(MATCHES_QUERY, { variables: { listingId: lostId } });
    expect(result.errors).toBeUndefined();
    expect(result.data?.matchesFor).toEqual([]);
  });

  test("what a match, the other side's view and the notices say holds nothing the OCR read", async () => {
    const owner = await listingsAs(kit, 1);
    const finder = await listingsAs(kit, 2);
    const lostId = await declareCni(owner, "LOST", FAKE_CNI.number);
    const foundId = await declareCni(finder, "FOUND", FAKE_CNI.number);
    const found = await finder.listings.find(foundId);
    const raw = [
      await kit
        .client(owner.token)
        .query(MATCHES_QUERY, { variables: { listingId: lostId } }),
      await kit
        .client(finder.token)
        .query(MATCHES_QUERY, { variables: { listingId: foundId } }),
      await kit.client(owner.token).query(NOTICES_QUERY),
      await kit.client(finder.token).query(NOTICES_QUERY),
    ]
      .map((result) => JSON.stringify(result))
      .join("\n");
    // Ids and dates hold digits by chance: taken out before the number is looked for.
    const text = raw.replace(
      /[0-9a-f]{8}-[0-9a-f-]{27}|[0-9a-f]{24}|\d{4}-\d{2}-\d{2}T[\d:.]+Z/g,
      "_",
    );
    for (const secret of [
      FAKE_CNI.number,
      FAKE_CNI.number.slice(2),
      FAKE_CNI.number.slice(-4),
      "ESSAI",
      "PIERRE",
      "Essai",
      found?.idNumberHash as string,
      found?.idHolderHash as string,
      found?.idLast4Hash as string,
      found?.idFields as string,
    ]) {
      expect(text).not.toContain(secret);
    }
    expect(text).not.toMatch(/phone|\+237|authorId/i);
  });
});
