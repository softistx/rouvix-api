import { beforeEach, describe, expect, test } from "bun:test";
import { mongo } from "@/config/db";
import { type AuthApp, authApp } from "~/auth";
import { selfieOf } from "~/claims";
import { clearDatabase, resetConfig } from "~/db";
import { listingsAs } from "~/listings";
import { issuesOf, refusal } from "~/refusals";
import { publishFound } from "~/search";
import { ClaimsService } from "./claims.service";

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});

type Me = Awaited<ReturnType<typeof listingsAs>>;

async function listingOf(id: string) {
  const listing = await mongo.db.listings.findById(id);
  if (listing === undefined) throw new Error("no such listing");
  return listing;
}

async function claimOf(id: string) {
  const claim = await mongo.db.claims.findById(id);
  if (claim === undefined) throw new Error("no such claim");
  return claim;
}

const foundBy = async (finder: Me) =>
  listingOf((await publishFound(finder))._id.toHexString());

const codeOf = async (promise: Promise<unknown>) =>
  (await refusal(promise)).extensions["code"];

describe("create", () => {
  test("stores the answers beside their questions and tells the finder", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const listing = await foundBy(finder);
    const claim = await claimant.services.claims.create(
      claimant.viewer,
      listing,
      { answers: [" Z "] },
    );
    expect(claim).toMatchObject({
      status: "PENDING",
      claimantId: claimant.viewer.id,
      answers: [{ prompt: "Quelle initiale est brodée ?", answer: "Z" }],
      digitsMatched: null,
      selfieKey: null,
    });
    await kit.auth.background.settled();
    expect(
      await mongo.db.notifications.count({
        accountId: finder.viewer.id,
        kind: "CLAIM",
      }),
    ).toBe(1);
  });

  test("a wrong number of answers is refused on `input.answers`", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const listing = await foundBy(finder);
    const issues = await issuesOf(
      claimant.services.claims.create(claimant.viewer, listing, {
        answers: [],
      }),
    );
    expect(issues.map((issue) => issue.path)).toEqual(["input.answers"]);
    expect(await mongo.db.claims.count({})).toBe(0);
  });

  test("a second claim on the same listing is already-claimed", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const listing = await foundBy(finder);
    await claimant.services.claims.create(claimant.viewer, listing, {
      answers: ["Z"],
    });
    expect(
      await codeOf(
        claimant.services.claims.create(claimant.viewer, listing, {
          answers: ["Z"],
        }),
      ),
    ).toBe("claims.errors.already-claimed");
  });

  test("a listing that is not open takes no claim", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const listing = await foundBy(finder);
    await finder.listings.close(
      finder.viewer,
      listing._id.toHexString(),
      "OTHER",
    );
    const closed = await listingOf(listing._id.toHexString());
    expect(
      await codeOf(
        claimant.services.claims.create(claimant.viewer, closed, {
          answers: ["Z"],
        }),
      ),
    ).toBe("claims.errors.not-open");
  });

  test("a fourth open claim is refused, and the third was the last", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    for (let i = 0; i < 3; i++) {
      await claimant.services.claims.create(
        claimant.viewer,
        await foundBy(finder),
        { answers: ["Z"] },
      );
    }
    const error = await refusal(
      claimant.services.claims.create(claimant.viewer, await foundBy(finder), {
        answers: ["Z"],
      }),
    );
    expect(error.extensions["code"]).toBe("claims.errors.limit");
    expect(error.extensions["params"]).toEqual({ limit: 3 });
    expect(await mongo.db.claims.count({})).toBe(3);
  });

  test("a claimant below the trust limit has one open claim", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    await claimant.services.trust.record(claimant.viewer.id, {
      kind: "suspension",
    });
    await claimant.services.trust.record(claimant.viewer.id, {
      kind: "upheld-report",
    });
    expect(await claimant.services.trust.isLow(claimant.viewer.id)).toBe(true);
    await claimant.services.claims.create(
      claimant.viewer,
      await foundBy(finder),
      { answers: ["Z"] },
    );
    const error = await refusal(
      claimant.services.claims.create(claimant.viewer, await foundBy(finder), {
        answers: ["Z"],
      }),
    );
    expect(error.extensions["code"]).toBe("claims.errors.limit");
    expect(error.extensions["params"]).toEqual({ limit: 1 });
    expect(await mongo.db.claims.count({})).toBe(1);
  });

  test("a sixth claim in a day is daily-limit with the wait", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    for (let i = 0; i < 5; i++) {
      const claim = await claimant.services.claims.create(
        claimant.viewer,
        await foundBy(finder),
        { answers: ["Z"] },
      );
      await claimant.services.claims.withdraw(
        claimant.viewer,
        claim._id.toHexString(),
      );
    }
    const error = await refusal(
      claimant.services.claims.create(claimant.viewer, await foundBy(finder), {
        answers: ["Z"],
      }),
    );
    expect(error.extensions["code"]).toBe("claims.errors.daily-limit");
    expect(error.extensions["status"] ?? 429).toBe(429);
  });
});

describe("withdraw, decide and settle", () => {
  async function waiting() {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const listing = await foundBy(finder);
    const claim = await claimant.services.claims.create(
      claimant.viewer,
      listing,
      { answers: ["Z"] },
    );
    return { finder, claimant, listing, claim };
  }

  test("only the claimant withdraws, and only a waiting claim", async () => {
    const { finder, claimant, claim } = await waiting();
    const id = claim._id.toHexString();
    expect(
      await codeOf(finder.services.claims.withdraw(finder.viewer, id)),
    ).toBe("claims.errors.claim-not-found");
    expect(
      (await claimant.services.claims.withdraw(claimant.viewer, id)).status,
    ).toBe("WITHDRAWN");
    expect(
      await codeOf(claimant.services.claims.withdraw(claimant.viewer, id)),
    ).toBe("claims.errors.not-pending");
  });

  test("accepting moves the listing to CLAIMED and tells the claimant", async () => {
    const { finder, claimant, listing, claim } = await waiting();
    const accepted = await finder.services.claims.decide(
      finder.viewer,
      claim,
      "ACCEPTED",
    );
    expect(accepted.status).toBe("ACCEPTED");
    expect(accepted.decidedAt).not.toBeNull();
    expect((await listingOf(listing._id.toHexString())).status).toBe("CLAIMED");
    await kit.auth.background.settled();
    expect(
      await mongo.db.notifications.count({
        accountId: claimant.viewer.id,
        kind: "CLAIM",
      }),
    ).toBe(1);
  });

  test("rejecting leaves the listing open", async () => {
    const { finder, listing, claim } = await waiting();
    const rejected = await finder.services.claims.decide(
      finder.viewer,
      claim,
      "REJECTED",
    );
    expect(rejected.status).toBe("REJECTED");
    expect((await listingOf(listing._id.toHexString())).status).toBe("OPEN");
  });

  test("a decided claim is not decided again", async () => {
    const { finder, claim } = await waiting();
    await finder.services.claims.decide(finder.viewer, claim, "REJECTED");
    expect(
      await codeOf(
        finder.services.claims.decide(finder.viewer, claim, "ACCEPTED"),
      ),
    ).toBe("claims.errors.not-pending");
  });

  test("closing the listing expires its waiting claims", async () => {
    const { finder, listing, claim } = await waiting();
    await finder.listings.close(
      finder.viewer,
      listing._id.toHexString(),
      "OTHER",
    );
    expect((await claimOf(claim._id.toHexString())).status).toBe("EXPIRED");
  });

  test("a listing closed while an accept is in flight expires the claim", async () => {
    const { finder, claimant, listing } = await waiting();
    const key = await selfieOf(kit, claimant);
    const claim = await mongo.db.claims.findFirst({
      listingId: listing._id,
    });
    if (claim === undefined) throw new Error("no claim");
    await mongo.db.claims.updateMany({ _id: claim._id }, { selfieKey: key });
    const deleted: string[] = [];
    const service = new ClaimsService(mongo, {
      trust: { record: async () => undefined, isLow: async () => false },
      conversations: {
        open: async () => undefined as never,
        openedClaims: async () => new Set<string>(),
      },
      listings: {
        find: (id) => mongo.db.listings.findById(id),
        markClaimed: async (viewer, id) => {
          await finder.listings.close(viewer, id, "OTHER");
          throw new Error("listing closed");
        },
        publicByIds: async () => [],
      },
      notifier: { notify: async () => null },
      vault: finder.services.claims["deps"].vault,
      bucket: { delete: async ({ key: object }) => void deleted.push(object) },
      background: { run: () => undefined },
      now: () => new Date(),
    });
    const fresh = await claimOf(claim._id.toHexString());
    await expect(
      service.decide(finder.viewer, { ...fresh, selfieKey: key }, "ACCEPTED"),
    ).rejects.toThrow("listing closed");
    const after = await claimOf(claim._id.toHexString());
    expect(after.status).toBe("EXPIRED");
    expect(after.selfieKey).toBeNull();
    expect(deleted.length).toBe(1);
    expect(await mongo.db.listingUploads.findById(key)).toBeUndefined();
  });

  test("a chat that failed to open after an accept is opened by the next healChats, from either side", async () => {
    const { finder, claimant, claim } = await waiting();
    const real = finder.services.claims["deps"];
    let failing = true;
    const flaky = new ClaimsService(mongo, {
      ...real,
      conversations: {
        open: async (finderId, accepted) => {
          if (failing) throw new Error("mongo down");
          return real.conversations.open(finderId, accepted, null);
        },
        openedClaims: (ids) => real.conversations.openedClaims(ids),
      },
    });
    const original = console.error;
    console.error = () => undefined;
    try {
      await flaky.decide(finder.viewer, claim, "ACCEPTED");
    } finally {
      console.error = original;
    }
    expect(await mongo.db.conversations.count({})).toBe(0);
    failing = false;
    await flaky.healChats(claimant.viewer);
    const chats = await mongo.db.conversations.findMany({
      filter: {},
      limit: 5,
    });
    expect(chats).toHaveLength(1);
    expect(chats[0]).toMatchObject({
      finderId: finder.viewer.id,
      claimantId: claimant.viewer.id,
    });
    await flaky.healChats(finder.viewer);
    await flaky.healChats(claimant.viewer);
    expect(await mongo.db.conversations.count({})).toBe(1);
  });
});
