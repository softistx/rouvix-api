import { beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import { mongo } from "@/config/db";
import { ephemeralIdVault } from "@/vault";
import { clearDatabase } from "~/db";
import { refusal } from "~/refusals";
import { HandoversService } from "./handovers.service";

const F = "11111111-0000-7000-8000-111111111111";
const C = "22222222-0000-7000-8000-222222222222";
const DAY = 86_400_000;
const as = (id: string) => ({ id }) as unknown as Viewer;
const PLACE = new ObjectId();

const POINT = { type: "Point", coordinates: [9.7, 4.05] };
let clock: Date | undefined;
let calls: string[];
let closeFails: boolean;
let notified: string[];
// One key for every service of a spec, so a code hashed by one is read by all.
const vault = ephemeralIdVault();
const service = () =>
  new HandoversService(mongo, {
    access: { isOrgAgent: async () => false } as never,
    trust: { record: async () => undefined },
    safePlaces: {
      near: async () => [],
      find: async (id: ObjectId) =>
        id.equals(PLACE)
          ? ({
              _id: PLACE,
              name: "Commissariat",
              city: "Douala",
              location: POINT,
            } as never)
          : undefined,
    },
    listings: {
      find: async () => undefined,
      close: async () => {
        calls.push("close");
        if (closeFails) throw new Error("boom");
      },
    },
    register: { handedOver: async () => undefined },
    matches: {
      settleFound: async () => {
        calls.push("match");
      },
    },
    notifier: {
      notify: async (to: string) => {
        notified.push(to);
        return undefined as never;
      },
    },
    background: { run: (_name, task) => void task() },
    vault,
    now: () => clock ?? new Date(),
  });

const code = (promise: Promise<unknown>) =>
  refusal(promise).then((e) => e.extensions["code"]);

beforeEach(async () => {
  await clearDatabase();
  calls = [];
  notified = [];
  closeFails = false;
  clock = undefined;
});

async function conversation(status: "OPEN" | "BLOCKED" = "OPEN") {
  const made = await mongo.db.conversations.create({
    listingId: new ObjectId(),
    claimId: new ObjectId(),
    finderId: F,
    claimantId: C,
  });
  if (status === "BLOCKED") {
    await mongo.db.conversations.updateMany(
      { _id: made._id },
      { status: "BLOCKED", blockedBy: C },
    );
  }
  return (await mongo.db.conversations.findById(made._id)) as NonNullable<
    Awaited<ReturnType<typeof mongo.db.conversations.findById>>
  >;
}

const tomorrow = () => new Date(Date.now() + DAY);
const place = () => PLACE.toHexString();

async function agreed() {
  const chat = await conversation();
  const s = service();
  const proposed = await s.propose(as(F), chat, {
    safePlaceId: place(),
    at: tomorrow(),
  });
  const { handover, code: secret } = await s.accept(as(C), proposed);
  return { s, handover, secret };
}

describe("propose", () => {
  test("the finder proposes, copying the place, and the claimant is told", async () => {
    const chat = await conversation();
    const made = await service().propose(as(F), chat, {
      safePlaceId: place(),
      at: tomorrow(),
    });
    expect(made).toMatchObject({
      status: "PROPOSED",
      placeName: "Commissariat",
      placeCity: "Douala",
      codeHash: null,
    });
    expect(notified).toEqual([C]);
  });

  test("a waiting proposal is replaced, an agreed one is not", async () => {
    const chat = await conversation();
    const s = service();
    const first = await s.propose(as(F), chat, {
      safePlaceId: place(),
      at: tomorrow(),
    });
    const later = new Date(Date.now() + 3 * DAY);
    const second = await s.propose(as(F), chat, {
      safePlaceId: place(),
      at: later,
    });
    expect(second._id.equals(first._id)).toBe(true);
    expect(second.at.getTime()).toBe(later.getTime());
    await s.accept(as(C), second);
    expect(
      await code(
        s.propose(as(F), chat, { safePlaceId: place(), at: tomorrow() }),
      ),
    ).toBe("handovers.errors.already-agreed");
  });

  test("refuses the claimant, a blocked chat, a bad time and an unknown place", async () => {
    const chat = await conversation();
    const s = service();
    const input = { safePlaceId: place(), at: tomorrow() };
    expect(await code(s.propose(as(C), chat, input))).toBe(
      "handovers.errors.not-finder",
    );
    expect(
      await code(s.propose(as(F), await conversation("BLOCKED"), input)),
    ).toBe("conversations.errors.blocked");
    expect(
      await code(
        s.propose(as(F), chat, { ...input, at: new Date(Date.now() - DAY) }),
      ),
    ).toBe("validation.errors.invalid-input");
    for (const safePlaceId of [new ObjectId().toHexString(), "nope"]) {
      expect(
        await code(s.propose(as(F), chat, { ...input, safePlaceId })),
      ).toBe("validation.errors.invalid-input");
    }
  });
});

describe("accept", () => {
  test("returns a six-digit code once and stores only its hash", async () => {
    const { handover, secret } = await agreed();
    expect(secret).toMatch(/^\d{6}$/);
    expect(handover.status).toBe("AGREED");
    const row = await mongo.db.handovers.findById(handover._id);
    expect(JSON.stringify(row)).not.toContain(secret);
    expect(row?.codeHash).toHaveLength(64);
  });

  test("only the claimant, only once", async () => {
    const chat = await conversation();
    const s = service();
    const proposed = await s.propose(as(F), chat, {
      safePlaceId: place(),
      at: tomorrow(),
    });
    expect(await code(s.accept(as(F), proposed))).toBe(
      "handovers.errors.not-claimant",
    );
    await s.accept(as(C), proposed);
    expect(await code(s.accept(as(C), proposed))).toBe(
      "handovers.errors.not-proposed",
    );
  });
});

describe("reissueCode", () => {
  test("a lost code is replaced after five failed tries, and the old one is refused", async () => {
    const { s, handover, secret } = await agreed();
    const wrong = secret === "000000" ? "000001" : "000000";
    for (let n = 0; n < 5; n++) {
      await refusal(s.confirm(as(F), handover, wrong));
    }
    expect(await code(s.confirm(as(F), handover, secret))).toBe(
      "handovers.errors.code-attempts",
    );
    const fresh = await s.reissueCode(as(C), handover);
    expect(fresh.code).toMatch(/^\d{6}$/);
    expect(fresh.handover.status).toBe("AGREED");
    const again = await mongo.db.handovers.findById(handover._id);
    if (again === undefined) throw new Error("no handover");
    if (fresh.code !== secret) {
      expect(await code(s.confirm(as(F), again, secret))).toBe(
        "handovers.errors.code-invalid",
      );
    }
    const done = await s.confirm(as(F), again, fresh.code);
    expect(done.status).toBe("CONFIRMED");
  });

  test("only the claimant, only while agreed", async () => {
    const { s, handover } = await agreed();
    expect(await code(s.reissueCode(as(F), handover))).toBe(
      "handovers.errors.not-claimant",
    );
    const chat = await conversation();
    const proposed = await s.propose(as(F), chat, {
      safePlaceId: place(),
      at: tomorrow(),
    });
    expect(await code(s.reissueCode(as(C), proposed))).toBe(
      "handovers.errors.not-agreed",
    );
    await mongo.db.handovers.updateMany(
      { _id: handover._id },
      { status: "CONFIRMED", confirmedAt: new Date() },
    );
    expect(await code(s.reissueCode(as(C), handover))).toBe(
      "handovers.errors.not-agreed",
    );
  });
});

describe("confirm", () => {
  test("a blocked conversation stays recoverable: the code still confirms", async () => {
    const { s, handover, secret } = await agreed();
    await mongo.db.conversations.updateMany(
      { _id: handover.conversationId },
      { status: "BLOCKED", blockedBy: C },
    );
    const done = await s.confirm(as(F), handover, secret);
    expect(done.status).toBe("CONFIRMED");
  });

  test("a good code confirms, closes the listing and settles the match", async () => {
    const { s, handover, secret } = await agreed();
    const done = await s.confirm(as(F), handover, secret);
    expect(done.status).toBe("CONFIRMED");
    expect(calls).toEqual(["close", "match"]);
    expect(notified.at(-1)).toBe(C);
  });

  test("a side-effect failure is logged and does not undo the confirm", async () => {
    closeFails = true;
    const { s, handover, secret } = await agreed();
    const original = console.error;
    const logged: unknown[] = [];
    console.error = (...args: unknown[]) => logged.push(args);
    try {
      const done = await s.confirm(as(F), handover, secret);
      expect(done.status).toBe("CONFIRMED");
    } finally {
      console.error = original;
    }
    expect(logged).toHaveLength(1);
    expect(calls).toEqual(["close", "match"]);
  });

  test("wrong codes count down, the sixth try is never compared", async () => {
    const { s, handover, secret } = await agreed();
    const wrong = secret === "000000" ? "000001" : "000000";
    const params: unknown[] = [];
    for (let n = 0; n < 5; n++) {
      const error = await refusal(s.confirm(as(F), handover, wrong));
      expect(error.extensions["code"]).toBe("handovers.errors.code-invalid");
      params.push(error.extensions["params"]);
    }
    expect(params).toEqual([4, 3, 2, 1, 0].map((remaining) => ({ remaining })));
    expect(await code(s.confirm(as(F), handover, secret))).toBe(
      "handovers.errors.code-attempts",
    );
    expect(calls).toEqual([]);
  });

  test("a malformed code is a wrong code; the claimant and an unagreed handover are refused", async () => {
    const { s, handover } = await agreed();
    expect(await code(s.confirm(as(F), handover, "12ab"))).toBe(
      "handovers.errors.code-invalid",
    );
    expect(await code(s.confirm(as(C), handover, "123456"))).toBe(
      "handovers.errors.not-finder",
    );
    const chat = await conversation();
    const proposed = await service().propose(as(F), chat, {
      safePlaceId: place(),
      at: tomorrow(),
    });
    expect(await code(s.confirm(as(F), proposed, "123456"))).toBe(
      "handovers.errors.not-agreed",
    );
  });

  test("a confirm that loaded the old hash loses against a reissue", async () => {
    const { s, handover, secret } = await agreed();
    await s.reissueCode(as(C), handover);
    expect(await code(s.confirm(as(F), handover, secret))).toBe(
      "handovers.errors.not-agreed",
    );
    const again = await mongo.db.handovers.findById(handover._id);
    expect(again?.status).toBe("AGREED");
  });

  test("two confirms with the right code settle once", async () => {
    const { s, handover, secret } = await agreed();
    const results = await Promise.allSettled([
      s.confirm(as(F), handover, secret),
      s.confirm(as(F), handover, secret),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(calls).toEqual(["close", "match"]);
  });
});

describe("reads", () => {
  test("finds the handover of a conversation or by id", async () => {
    const { s, handover } = await agreed();
    const chat = await mongo.db.conversations.findById(handover.conversationId);
    expect(
      (await s.ofConversation(chat as never))?._id.equals(handover._id),
    ).toBe(true);
    expect(
      (await s.find(handover._id.toHexString()))?._id.equals(handover._id),
    ).toBe(true);
    expect(s.find("nope")).toBeUndefined();
  });

  test("suggests every safe place kind", async () => {
    let asked: unknown;
    const s = new HandoversService(mongo, {
      access: { isOrgAgent: async () => false } as never,
      trust: { record: async () => undefined },
      safePlaces: {
        near: async (_p, o) => {
          asked = o;
          return [];
        },
        find: async () => undefined,
      },
      listings: { find: async () => undefined, close: async () => undefined },
      register: { handedOver: async () => undefined },
      matches: { settleFound: async () => undefined },
      notifier: { notify: async () => undefined as never },
      background: { run: () => undefined },
      vault: ephemeralIdVault(),
      now: () => new Date(),
    });
    await s.suggestSafePlaces({
      geo: { type: "Point", coordinates: [9.7, 4.05] },
      place: { point: { type: "Point", coordinates: [9.7, 4.05] } },
      countryCode: "CM",
    } as never);
    expect(asked).toMatchObject({
      countryCode: "CM",
      first: 5,
    });
  });
});
