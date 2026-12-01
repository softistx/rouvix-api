import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase, resetConfig } from "~/db";
import { graphql } from "~/generated/graphql";
import { jpegOf } from "~/images";
import { documentContent, listingsAs, photoOf } from "~/listings";
import { FAKE_CNI, fakeCniLines } from "~/ocr";
import { publishFound } from "~/search";

// Claims (spec §5.9): answers to the finder's questions and, on an ID
// document, the number's last four characters and a selfie. Limits, a lock
// after three failed proofs, a decision by the finder; nothing of the finder's
// private data reaches the claimant, nothing of the claimant's proof is kept
// but whether it matched.

const REQUIREMENTS_QUERY = graphql(`
  query ClaimRequirementsFor($listingId: ID!) {
    claimRequirements(listingId: $listingId) { prompts needsLast4 needsSelfie }
  }
`);

const CREATE_MUTATION = graphql(`
  mutation CreateClaim($input: CreateClaimInput!) {
    createClaim(input: $input) {
      id listingId status answers { prompt answer } decidedAt createdAt
    }
  }
`);

const MINE_QUERY = graphql(`
  query MyClaims { myClaims { id listingId status answers { prompt answer } } }
`);

const REVIEW_QUERY = graphql(`
  query ListingClaims($listingId: ID!) {
    listingClaims(listingId: $listingId) {
      id status answers { prompt answer } digitsMatched selfieKey
    }
  }
`);

const WITHDRAW_MUTATION = graphql(`
  mutation WithdrawClaim($id: ID!) { withdrawClaim(id: $id) { id status } }
`);

const ACCEPT_MUTATION = graphql(`
  mutation AcceptClaim($id: ID!) { acceptClaim(id: $id) { id status } }
`);

const REJECT_MUTATION = graphql(`
  mutation RejectClaim($id: ID!) { rejectClaim(id: $id) { id status } }
`);

const NOTICES_QUERY = graphql(`
  query ClaimNotices { notifications { edges { node { kind listingId } } } }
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

const paramsOf = (result: { errors?: readonly unknown[] }) =>
  (result.errors?.[0] as { extensions?: { params?: unknown } } | undefined)
    ?.extensions?.params;

async function foundCni(finder: Me) {
  kit.ocr.answer(fakeCniLines(FAKE_CNI.number));
  const key = await photoOf(kit, finder.token);
  const listing = await finder.listings.declare(
    finder.viewer,
    {
      ...documentContent({ photoKeys: [key] }),
      kind: "FOUND",
      publish: true,
    },
    null,
  );
  await kit.auth.background.settled();
  return listing._id.toHexString();
}

async function selfieOf(me: Me) {
  const bytes = await jpegOf(900, 900);
  const response = await kit.app.fetch(
    new Request("http://localhost/media/claim-selfies", {
      method: "PUT",
      headers: {
        "content-type": "image/jpeg",
        "content-length": String(bytes.length),
        authorization: `Bearer ${me.token}`,
        "x-rouvix-client": "spec",
      },
      body: bytes as BodyInit,
    }),
  );
  expect(response.status).toBe(200);
  return ((await response.json()) as { key: string }).key;
}

const readSelfie = async (key: string, token?: string) =>
  (
    await kit.app.fetch(
      new Request(`http://localhost/media/claim-selfies/${key}/full`, {
        headers: {
          "x-rouvix-client": "spec",
          ...(token && { authorization: `Bearer ${token}` }),
        },
      }),
    )
  ).status;

const claim = (me: Me, input: object) =>
  kit
    .client(me.token)
    .query(CREATE_MUTATION, { variables: { input: input as never } });

describe("a claim on a plain item", () => {
  test("asks the finder's questions, then waits for the finder", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const listingId = (await publishFound(finder))._id.toHexString();
    expect(
      (
        await kit
          .client(claimant.token)
          .query(REQUIREMENTS_QUERY, { variables: { listingId } })
      ).data?.claimRequirements,
    ).toEqual({
      prompts: ["Quelle initiale est brodée ?"],
      needsLast4: false,
      needsSelfie: false,
    });
    const made = await claim(claimant, { listingId, answers: ["Z"] });
    expect(made.errors).toBeUndefined();
    expect(made.data?.createClaim).toMatchObject({
      listingId,
      status: "PENDING",
      answers: [{ prompt: "Quelle initiale est brodée ?", answer: "Z" }],
      decidedAt: null,
    });
    const mine = await kit.client(claimant.token).query(MINE_QUERY);
    expect(mine.data?.myClaims.map((c) => c.status)).toEqual(["PENDING"]);
    const review = await kit
      .client(finder.token)
      .query(REVIEW_QUERY, { variables: { listingId } });
    expect(review.data?.listingClaims).toMatchObject([
      { status: "PENDING", answers: [{ answer: "Z" }], digitsMatched: null },
    ]);
    await kit.auth.background.settled();
    const notices = await kit.client(finder.token).query(NOTICES_QUERY);
    expect(notices.data?.notifications.edges.map((e) => e.node)).toContainEqual(
      {
        kind: "CLAIM",
        listingId,
      },
    );
  });

  test("the finder, a stranger and a visitor", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const stranger = await listingsAs(kit, 3);
    const listingId = (await publishFound(finder))._id.toHexString();
    expect(codeOf(await claim(finder, { listingId, answers: ["Z"] }))).toBe(
      "claims.errors.own-listing",
    );
    const visitor = await kit.client().query(CREATE_MUTATION, {
      variables: { input: { listingId, answers: ["Z"] } },
    });
    expect(codeOf(visitor)).toBe("auth.errors.unauthenticated");
    await claim(claimant, { listingId, answers: ["Z"] });
    expect(
      codeOf(
        await kit
          .client(stranger.token)
          .query(REVIEW_QUERY, { variables: { listingId } }),
      ),
    ).toBe("listings.errors.listing-not-found");
    expect(
      codeOf(
        await kit
          .client(claimant.token)
          .query(REVIEW_QUERY, { variables: { listingId } }),
      ),
    ).toBe("listings.errors.listing-not-found");
  });

  test("the finder accepts: the listing is claimed, the claimant is told", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const listingId = (await publishFound(finder))._id.toHexString();
    const id = (await claim(claimant, { listingId, answers: ["Z"] })).data
      ?.createClaim.id as string;
    expect(
      codeOf(
        await kit
          .client(claimant.token)
          .query(ACCEPT_MUTATION, { variables: { id } }),
      ),
    ).toBe("claims.errors.claim-not-found");
    const accepted = await kit
      .client(finder.token)
      .query(ACCEPT_MUTATION, { variables: { id } });
    expect(accepted.data?.acceptClaim.status).toBe("ACCEPTED");
    expect((await finder.listings.find(listingId))?.status).toBe("CLAIMED");
    await kit.auth.background.settled();
    const notices = await kit.client(claimant.token).query(NOTICES_QUERY);
    expect(notices.data?.notifications.edges.map((e) => e.node)).toContainEqual(
      {
        kind: "CLAIM",
        listingId,
      },
    );
    const again = await kit
      .client(finder.token)
      .query(REJECT_MUTATION, { variables: { id } });
    expect(codeOf(again)).toBe("claims.errors.not-pending");
  });

  test("the claimant withdraws; nobody else does", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const listingId = (await publishFound(finder))._id.toHexString();
    const id = (await claim(claimant, { listingId, answers: ["Z"] })).data
      ?.createClaim.id as string;
    expect(
      codeOf(
        await kit
          .client(finder.token)
          .query(WITHDRAW_MUTATION, { variables: { id } }),
      ),
    ).toBe("claims.errors.claim-not-found");
    const done = await kit
      .client(claimant.token)
      .query(WITHDRAW_MUTATION, { variables: { id } });
    expect(done.data?.withdrawClaim.status).toBe("WITHDRAWN");
  });

  test("a fourth waiting claim is refused with the limit", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    for (let i = 0; i < 3; i++) {
      const listingId = (await publishFound(finder))._id.toHexString();
      expect(
        (await claim(claimant, { listingId, answers: ["Z"] })).errors,
      ).toBeUndefined();
    }
    const listingId = (await publishFound(finder))._id.toHexString();
    const refused = await claim(claimant, { listingId, answers: ["Z"] });
    expect(codeOf(refused)).toBe("claims.errors.limit");
    expect(paramsOf(refused)).toEqual({ limit: 3 });
  });
});

describe("a claim on an ID document", () => {
  test("asks the last characters and a selfie, and shows the finder only whether they matched", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const listingId = await foundCni(finder);
    expect(
      (
        await kit
          .client(claimant.token)
          .query(REQUIREMENTS_QUERY, { variables: { listingId } })
      ).data?.claimRequirements,
    ).toMatchObject({ needsLast4: true, needsSelfie: true });
    const selfieKey = await selfieOf(claimant);
    expect(
      (await claim(claimant, { listingId, answers: ["Z"] })).errors,
    ).toBeDefined();
    const made = await claim(claimant, {
      listingId,
      answers: ["Z"],
      idNumberLast4: FAKE_CNI.number.slice(-4),
      selfieKey,
    });
    expect(made.errors).toBeUndefined();
    const review = await kit
      .client(finder.token)
      .query(REVIEW_QUERY, { variables: { listingId } });
    expect(review.data?.listingClaims).toMatchObject([
      { status: "PENDING", digitsMatched: true, selfieKey },
    ]);
    expect(await readSelfie(selfieKey, finder.token)).toBe(200);
    expect(await readSelfie(selfieKey, claimant.token)).not.toBe(200);
    expect(await readSelfie(selfieKey)).not.toBe(200);
    const stored = JSON.stringify(
      await kit.client(claimant.token).query(MINE_QUERY),
    );
    expect(stored).not.toContain(selfieKey);
    expect(stored).not.toContain(FAKE_CNI.number.slice(-4));
  });

  test("a wrong ending counts down the tries, then locks the listing", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const listingId = await foundCni(finder);
    const wrong = async () =>
      claim(claimant, {
        listingId,
        answers: ["Z"],
        idNumberLast4: "0000",
        selfieKey: await selfieOf(claimant),
      });
    const first = await wrong();
    expect(codeOf(first)).toBe("claims.errors.proof-failed");
    expect(paramsOf(first)).toEqual({ remaining: 2 });
    expect(paramsOf(await wrong())).toEqual({ remaining: 1 });
    expect(codeOf(await wrong())).toBe("claims.errors.locked");
    expect(codeOf(await wrong())).toBe("claims.errors.locked");
    const review = await kit
      .client(finder.token)
      .query(REVIEW_QUERY, { variables: { listingId } });
    for (const item of review.data?.listingClaims ?? []) {
      expect(item).toMatchObject({
        status: "PROOF_FAILED",
        digitsMatched: false,
        selfieKey: null,
      });
    }
  });

  test("the finder's own data never reaches the claimant", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const listingId = await foundCni(finder);
    const selfieKey = await selfieOf(claimant);
    await claim(claimant, {
      listingId,
      answers: ["Z"],
      idNumberLast4: FAKE_CNI.number.slice(-4),
      selfieKey,
    });
    const found = await finder.listings.find(listingId);
    const raw = [
      JSON.stringify(await kit.client(claimant.token).query(MINE_QUERY)),
      JSON.stringify(
        await kit
          .client(claimant.token)
          .query(REQUIREMENTS_QUERY, { variables: { listingId } }),
      ),
      JSON.stringify(await kit.client(claimant.token).query(NOTICES_QUERY)),
    ].join("\n");
    for (const secret of [
      FAKE_CNI.number,
      "ESSAI",
      found?.idNumberHash as string,
      found?.idLast4Hash as string,
      found?.idFields as string,
    ]) {
      expect(raw).not.toContain(secret);
    }
  });
});
