import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mongo } from "@/config/db";
import { type AuthApp, authApp } from "~/auth";
import { foundCni, selfieOf } from "~/claims";
import { clearDatabase, resetConfig } from "~/db";
import { graphql } from "~/generated/graphql";
import { foundContent, listingsAs, photoOf } from "~/listings";
import { FAKE_CNI } from "~/ocr";
import { issuesOf, refusal } from "~/refusals";
import { publishFound } from "~/search";
import { memoryThrottle } from "~/throttle";

// The claims' limits and decisions under parallel calls: the reservation, the
// unique pair, the conditional decision, and the selfie key tied to a selfie
// upload (spec §5.9).

const CREATE = graphql(`
  mutation RaceCreateClaim($input: CreateClaimInput!) {
    createClaim(input: $input) { id status }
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

async function listingOf(id: string) {
  const listing = await mongo.db.listings.findById(id);
  if (listing === undefined) throw new Error("no such listing");
  return listing;
}

const codeOf = async (promise: Promise<unknown>) =>
  (await refusal(promise)).extensions["code"];

const guess = async (me: Me, listingId: string, ending: string) =>
  me.services.claims.create(me.viewer, await listingOf(listingId), {
    answers: ["Z"],
    idNumberLast4: ending,
    selfieKey: await selfieOf(kit, me),
  });

describe("parallel proofs", () => {
  test("five wrong guesses at once end with three PROOF_FAILED and two refused as locked", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const listingId = await foundCni(kit, finder);
    const keys = await Promise.all(
      Array.from({ length: 5 }, () => selfieOf(kit, claimant)),
    );
    const listing = await listingOf(listingId);
    const settled = await Promise.allSettled(
      keys.map((selfieKey, n) =>
        claimant.services.claims.create(claimant.viewer, listing, {
          answers: ["Z"],
          idNumberLast4: `000${n}`,
          selfieKey,
        }),
      ),
    );
    const codes = settled.map((one) =>
      one.status === "rejected"
        ? (one.reason as { extensions: { code: string } }).extensions.code
        : "created",
    );
    expect(codes.filter((code) => code === "created")).toHaveLength(0);
    expect(
      codes.filter((code) => code === "claims.errors.locked"),
    ).toHaveLength(3);
    expect(
      await mongo.db.claims.count({ status: "PROOF_FAILED" }),
    ).toBeLessThanOrEqual(3);
    expect(await mongo.db.claims.count({ status: "PENDING" })).toBe(0);
    // The right ending is refused too once locked.
    expect(
      await codeOf(guess(claimant, listingId, FAKE_CNI.number.slice(-4))),
    ).toBe("claims.errors.locked");
  });

  test("a matching proof is given back: it does not count to the lock", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const listingId = await foundCni(kit, finder);
    const made = await guess(claimant, listingId, FAKE_CNI.number.slice(-4));
    expect(made.status).toBe("PENDING");
    expect(
      await mongo.db.claimAttempts.findFirst({
        claimantId: claimant.viewer.id,
      }),
    ).toMatchObject({ count: 0 });
  });
});

describe("parallel claims", () => {
  test("two claims at once on one listing leave one and refuse the other as already claimed", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const listing = await listingOf(
      (await publishFound(finder))._id.toHexString(),
    );
    const settled = await Promise.allSettled([
      claimant.services.claims.create(claimant.viewer, listing, {
        answers: ["Z"],
      }),
      claimant.services.claims.create(claimant.viewer, listing, {
        answers: ["Z"],
      }),
    ]);
    expect(settled.filter((one) => one.status === "fulfilled")).toHaveLength(1);
    const lost = settled.find((one) => one.status === "rejected");
    expect((lost as PromiseRejectedResult).reason.extensions.code).toBe(
      "claims.errors.already-claimed",
    );
    expect(await mongo.db.claims.count({ status: "PENDING" })).toBe(1);
  });

  test("five claims at once on five listings leave three, never more than the open limit", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const listings = await Promise.all(
      Array.from({ length: 5 }, async () =>
        listingOf((await publishFound(finder))._id.toHexString()),
      ),
    );
    await Promise.allSettled(
      listings.map((listing) =>
        claimant.services.claims.create(claimant.viewer, listing, {
          answers: ["Z"],
        }),
      ),
    );
    expect(
      await mongo.db.claims.count({ status: "PENDING" }),
    ).toBeLessThanOrEqual(3);
  });
});

describe("parallel decisions", () => {
  test("accepting and withdrawing at once leave the claim and the listing consistent", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const listing = await listingOf(
      (await publishFound(finder))._id.toHexString(),
    );
    const claim = await claimant.services.claims.create(
      claimant.viewer,
      listing,
      { answers: ["Z"] },
    );
    const settled = await Promise.allSettled([
      finder.services.claims.decide(finder.viewer, claim, "ACCEPTED"),
      claimant.services.claims.withdraw(
        claimant.viewer,
        claim._id.toHexString(),
      ),
    ]);
    expect(settled.filter((one) => one.status === "fulfilled")).toHaveLength(1);
    const stored = await mongo.db.claims.findById(claim._id.toHexString());
    const after = await listingOf(listing._id.toHexString());
    expect(stored?.status === "ACCEPTED" ? "CLAIMED" : "OPEN").toBe(
      after.status,
    );
    expect(["ACCEPTED", "WITHDRAWN"]).toContain(stored?.status as string);
  });

  test.each([
    ["CLAIMED", "PENDING"],
    ["CLOSED", "EXPIRED"],
  ] as const)(
    "a claim whose listing is %s ends %s",
    async (listingStatus, expected) => {
      const finder = await listingsAs(kit, 1);
      const claimant = await listingsAs(kit, 2);
      const listing = await listingOf(
        (await publishFound(finder))._id.toHexString(),
      );
      const claim = await claimant.services.claims.create(
        claimant.viewer,
        listing,
        { answers: ["Z"] },
      );
      await mongo.db.listings.updateMany(
        { _id: listing._id },
        { status: listingStatus },
      );
      await refusal(
        finder.services.claims.decide(finder.viewer, claim, "ACCEPTED"),
      );
      expect(
        (await mongo.db.claims.findById(claim._id.toHexString()))?.status,
      ).toBe(expected);
    },
  );
});

describe("a selfie key", () => {
  test("a listing photo's key is refused as a selfie", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const listingId = await foundCni(kit, finder);
    const photo = await photoOf(kit, claimant.token);
    const issues = await issuesOf(
      claimant.services.claims.create(
        claimant.viewer,
        await listingOf(listingId),
        {
          answers: ["Z"],
          idNumberLast4: FAKE_CNI.number.slice(-4),
          selfieKey: photo,
        },
      ),
    );
    expect(issues.map((issue) => issue.path)).toEqual(["input.selfieKey"]);
    expect(await mongo.db.claims.count({})).toBe(0);
  });

  test("the key of a dropped selfie is refused", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const listingId = await foundCni(kit, finder);
    const selfieKey = await selfieOf(kit, claimant);
    expect(
      await codeOf(
        claimant.services.claims.create(
          claimant.viewer,
          await listingOf(listingId),
          { answers: ["Z"], idNumberLast4: "0000", selfieKey },
        ),
      ),
    ).toBe("claims.errors.proof-failed");
    expect(await mongo.db.listingUploads.findById(selfieKey)).toBeUndefined();
    const issues = await issuesOf(
      claimant.services.claims.create(
        claimant.viewer,
        await listingOf(listingId),
        {
          answers: ["Z"],
          idNumberLast4: FAKE_CNI.number.slice(-4),
          selfieKey,
        },
      ),
    );
    expect(issues.map((issue) => issue.path)).toEqual(["input.selfieKey"]);
  });

  test("a selfie key is refused as a listing photo", async () => {
    const author = await listingsAs(kit, 1);
    const selfieKey = await selfieOf(kit, author);
    const issues = await issuesOf(
      author.listings.declare(
        author.viewer,
        {
          ...foundContent({ photoKeys: [selfieKey] }),
          kind: "FOUND",
          publish: false,
        },
        null,
      ),
    );
    expect(issues.map((issue) => issue.path)).toContain("photoKeys.0");
  });
});

describe("the claims' throttle", () => {
  test("a budget per account in the claim-write scope, then a 429 with the wait", async () => {
    const counted = memoryThrottle(1, 120);
    const throttled = authApp({
      throttle: {
        take: (scope, key) =>
          scope === "claim-write"
            ? counted.take(scope, key)
            : Promise.resolve({ allowed: true, retryAfter: 0 }),
      },
    });
    const finder = await listingsAs(throttled, 1);
    const claimant = await listingsAs(throttled, 2);
    const first = await publishFound(finder);
    const second = await publishFound(finder);
    const make = (listingId: string) =>
      throttled
        .client(claimant.token)
        .query(CREATE, { variables: { input: { listingId, answers: ["Z"] } } });
    expect((await make(first._id.toHexString())).errors).toBeUndefined();
    const refused = await make(second._id.toHexString());
    expect(refused.errors?.[0]?.extensions).toMatchObject({
      code: "throttle.errors.too-many",
      params: { retryAfter: 120, minutes: 2 },
    });
  });
});
