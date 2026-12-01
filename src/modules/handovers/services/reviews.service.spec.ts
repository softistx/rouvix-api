import { beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import { mongo } from "@/config/db";
import { clearDatabase } from "~/db";
import { refusal } from "~/refusals";
import { ReviewsService } from "./reviews.service";

const F = "11111111-0000-7000-8000-111111111111";
const C = "22222222-0000-7000-8000-222222222222";
const X = "33333333-0000-7000-8000-333333333333";
const DAY = 86_400_000;

let badges: [string, boolean][];
let clock: number;
const service = (fail = false) =>
  new ReviewsService(mongo, {
    access: { isOrgAgent: async () => false } as never,
    trust: { record: async () => undefined },
    directory: {
      async setFinderBadge(id, badge) {
        if (fail) throw new Error("janus down");
        badges.push([id, badge]);
      },
    },
    now: () => new Date(clock),
  });
const as = (id: string) => ({ id }) as unknown as Viewer;

beforeEach(async () => {
  await clearDatabase();
  badges = [];
  clock = Date.now();
});

async function handover(
  over: {
    status?: "AGREED" | "CONFIRMED";
    confirmedAt?: Date | null;
    finderId?: string;
  } = {},
) {
  const status = over.status ?? "CONFIRMED";
  return mongo.db.handovers.create({
    conversationId: new ObjectId(),
    listingId: new ObjectId(),
    claimId: new ObjectId(),
    finderId: over.finderId ?? F,
    claimantId: C,
    status,
    safePlaceId: new ObjectId(),
    placeName: "Commissariat",
    placeCity: "Douala",
    at: new Date(clock),
    codeHash: "a".repeat(64),
    agreedAt: new Date(clock),
    confirmedAt:
      over.confirmedAt === undefined
        ? status === "CONFIRMED"
          ? new Date(clock)
          : null
        : over.confirmedAt,
  });
}

const code = (promise: Promise<unknown>) =>
  refusal(promise).then((e) => e.extensions["code"]);

describe("create", () => {
  test("stores one review towards the other side", async () => {
    const h = await handover();
    const made = await service().create(as(C), h, {
      stars: 5,
      thanks: " Merci ",
    });
    expect(made).toMatchObject({
      fromId: C,
      toId: F,
      stars: 5,
      thanks: "Merci",
    });
    const back = await service().create(as(F), h, { stars: 4 });
    expect(back).toMatchObject({ fromId: F, toId: C, thanks: null });
    expect(await service().ofHandover(h)).toHaveLength(2);
  });

  test("refuses a stranger, an unconfirmed handover and a closed window", async () => {
    const h = await handover();
    expect(await code(service().create(as(X), h, { stars: 5 }))).toBe(
      "handovers.errors.not-claimant",
    );
    const open = await handover({ status: "AGREED" });
    expect(await code(service().create(as(C), open, { stars: 5 }))).toBe(
      "handovers.errors.not-confirmed",
    );
    const old = await handover({ confirmedAt: new Date(clock - 15 * DAY) });
    expect(await code(service().create(as(C), old, { stars: 5 }))).toBe(
      "handovers.errors.review-closed",
    );
    expect(await mongo.db.reviews.count({})).toBe(0);
  });

  test("refuses stars out of range and over-long thanks", async () => {
    const h = await handover();
    expect(await code(service().create(as(C), h, { stars: 6 }))).toBe(
      "validation.errors.invalid-input",
    );
    expect(
      await code(
        service().create(as(C), h, { stars: 3, thanks: "a".repeat(301) }),
      ),
    ).toBe("validation.errors.invalid-input");
  });

  test("a second review from one side is refused, races included", async () => {
    const h = await handover();
    const results = await Promise.allSettled([
      service().create(as(C), h, { stars: 5 }),
      service().create(as(C), h, { stars: 4 }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await mongo.db.reviews.count({})).toBe(1);
  });
});

describe("the finder badge", () => {
  test("comes at three handovers with a 4+ average, and only when a finder is reviewed", async () => {
    const handovers = [await handover(), await handover(), await handover()];
    for (const h of handovers) await service().create(as(C), h, { stars: 4 });
    expect(badges.at(-1)).toEqual([F, true]);
    await service().create(as(F), handovers[0] as never, { stars: 1 });
    expect(badges.filter(([id]) => id === C)).toEqual([]);
  });

  test("is withheld below three handovers or a 4 average", async () => {
    const [a, b] = [await handover(), await handover()];
    await service().create(as(C), a as never, { stars: 5 });
    await service().create(as(C), b as never, { stars: 5 });
    expect(badges.at(-1)).toEqual([F, false]);
  });

  test("counts the reviews received as a finder only, never those received as a claimant", async () => {
    // F finds three items (4 stars each) and claims one, where F is reviewed
    // 1 star as a claimant; a fourth finder review then refreshes the badge:
    // it stays earned (4 on average over the finder reviews alone).
    const found = [await handover(), await handover(), await handover()];
    for (const h of found) await service().create(as(C), h, { stars: 4 });
    const claimed = await handover({ finderId: X });
    await mongo.db.handovers.updateMany(
      { _id: claimed._id },
      { claimantId: F },
    );
    const asClaimant = (await mongo.db.handovers.findById(
      claimed._id,
    )) as NonNullable<Awaited<ReturnType<typeof mongo.db.handovers.findById>>>;
    await service().create(as(X), asClaimant, { stars: 1 });
    badges.length = 0;
    const another = await handover();
    await service().create(as(C), another, { stars: 4 });
    expect(badges.at(-1)).toEqual([F, true]);
  });

  test("a janus failure is logged, never thrown", async () => {
    const h = await handover();
    const original = console.error;
    const logged: unknown[] = [];
    console.error = (...args: unknown[]) => logged.push(args);
    try {
      const made = await service(true).create(as(C), h, { stars: 5 });
      expect(made.stars).toBe(5);
    } finally {
      console.error = original;
    }
    expect(logged).toHaveLength(1);
  });
});
