import { beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import { mongo } from "@/config/db";
import { ephemeralIdVault } from "@/vault";
import { clearDatabase } from "~/db";
import { refusal } from "~/refusals";
import { HandoversService } from "./handovers.service";

// The counter-proposal, the code's validity and the documents written before
// either existed.
const F = "11111111-0000-7000-8000-111111111111";
const C = "22222222-0000-7000-8000-222222222222";
const AGENT = "33333333-0000-7000-8000-333333333333";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const START = new Date("2026-03-01T10:00:00Z");
const PLACE = new ObjectId();
const OTHER = new ObjectId();
const POINT = { type: "Point", coordinates: [9.7, 4.05] };
const as = (id: string) => ({ id }) as unknown as Viewer;

let clock: Date;
let notified: string[];
const vault = ephemeralIdVault();
const service = () =>
  new HandoversService(mongo, {
    access: {
      isOrgAgent: async (viewer: Viewer) => viewer.id === AGENT,
    } as never,
    trust: { record: async () => undefined },
    safePlaces: {
      near: async () => [],
      find: async (id: ObjectId) =>
        id.equals(PLACE) || id.equals(OTHER)
          ? ({
              _id: id,
              name: "Commissariat",
              city: "Douala",
              location: POINT,
            } as never)
          : undefined,
    },
    listings: { find: async () => undefined, close: async () => undefined },
    register: { handedOver: async () => undefined },
    matches: { settleFound: async () => undefined },
    notifier: {
      notify: async (to: string) => {
        notified.push(to);
        return undefined as never;
      },
    },
    background: { run: (_name, task) => void task() },
    vault,
    now: () => clock,
  });

const code = (promise: Promise<unknown>) =>
  refusal(promise).then((e) => e.extensions["code"]);
const at = (ms: number) => new Date(START.getTime() + ms);
const input = (ms = 2 * DAY) => ({
  safePlaceId: PLACE.toHexString(),
  at: at(ms),
});

beforeEach(async () => {
  await clearDatabase();
  clock = START;
  notified = [];
});

async function conversation(orgId: ObjectId | null = null) {
  return mongo.db.conversations.create({
    listingId: new ObjectId(),
    claimId: new ObjectId(),
    finderId: F,
    claimantId: C,
    orgId,
  });
}

async function proposed(orgId: ObjectId | null = null) {
  const chat = await conversation(orgId);
  const s = service();
  const by = orgId === null ? F : AGENT;
  const handover = await s.propose(as(by), chat, input());
  notified = [];
  return { s, chat, handover };
}

async function countered(orgId: ObjectId | null = null) {
  const made = await proposed(orgId);
  const handover = await made.s.counter(
    as(C),
    made.chat,
    made.handover,
    input(3 * DAY),
  );
  notified = [];
  return { ...made, handover };
}

// What a side saw on their screen, sent back with an acceptance.
const seen = (handover: { at: Date; safePlaceId: ObjectId }) => ({
  at: handover.at,
  safePlaceId: handover.safePlaceId.toHexString(),
});

const read = async (id: ObjectId) => {
  const found = await mongo.db.handovers.findById(id);
  if (found === undefined) throw new Error("no handover");
  return found;
};

// The fields a document written before this change does not have.
const makeLegacy = (id: ObjectId) =>
  mongo.db.handovers.raw.updateOne(
    { _id: id },
    { $unset: { proposedBy: "", placeLocation: "", codeExpiresAt: "" } },
  );

describe("counter", () => {
  test("the claimant replaces place and time, may revise it, and the finder is told", async () => {
    const { s, chat, handover } = await proposed();
    expect(handover.proposedBy).toBe("FINDER");
    expect(handover.placeLocation).toEqual(POINT as never);
    const first = await s.counter(as(C), chat, handover, input(3 * DAY));
    expect(first).toMatchObject({ status: "PROPOSED", proposedBy: "CLAIMANT" });
    const second = await s.counter(as(C), chat, first, input(4 * DAY));
    expect(second.at).toEqual(at(4 * DAY));
    expect(notified).toEqual([F, F]);
  });

  test("the finder's new proposal replaces the counter", async () => {
    const { s, chat } = await countered();
    const again = await s.propose(as(F), chat, input(5 * DAY));
    expect(again.proposedBy).toBe("FINDER");
  });

  test("refuses the finder, a blocked chat, a bad time or place, and an agreed handover", async () => {
    const { s, chat, handover } = await proposed();
    expect(await code(s.counter(as(F), chat, handover, input()))).toBe(
      "handovers.errors.not-claimant",
    );
    expect(
      await code(
        s.counter(as(C), { ...chat, status: "BLOCKED" }, handover, input()),
      ),
    ).toBe("conversations.errors.blocked");
    for (const bad of [
      input(-DAY),
      input(15 * DAY),
      { ...input(), safePlaceId: new ObjectId().toHexString() },
    ]) {
      expect(await code(s.counter(as(C), chat, handover, bad))).toBe(
        "validation.errors.invalid-input",
      );
    }
    await s.accept(as(C), handover);
    expect(await code(s.counter(as(C), chat, handover, input()))).toBe(
      "handovers.errors.not-proposed",
    );
  });
});

describe("acceptCounter", () => {
  test("agrees with no code, tells the claimant, who then gets one", async () => {
    const { s, handover } = await countered();
    const agreed = await s.acceptCounter(as(F), handover, seen(handover));
    expect(agreed).toMatchObject({
      status: "AGREED",
      codeHash: null,
      codeExpiresAt: null,
      agreedAt: START,
    });
    expect(agreed).not.toHaveProperty("code");
    expect(notified).toEqual([C]);
    expect(await code(s.confirm(as(F), agreed, "123456"))).toBe(
      "handovers.errors.code-not-issued",
    );
    const issued = await s.reissueCode(as(C), agreed);
    expect(issued.handover.codeExpiresAt).toEqual(at(4 * DAY));
    const done = await s.confirm(as(F), issued.handover, issued.code);
    expect(done.status).toBe("CONFIRMED");
  });

  test("an agent of the item's organisation accepts it", async () => {
    const { s, handover } = await countered(new ObjectId());
    const agreed = await s.acceptCounter(as(AGENT), handover, seen(handover));
    expect(agreed.status).toBe("AGREED");
  });

  test("refuses the claimant, the finder's own proposal and a second accept", async () => {
    const own = await proposed();
    expect(
      await code(own.s.acceptCounter(as(F), own.handover, seen(own.handover))),
    ).toBe("handovers.errors.not-proposed");
    const { s, handover } = await countered();
    expect(await code(s.acceptCounter(as(C), handover, seen(handover)))).toBe(
      "handovers.errors.not-finder",
    );
    await s.acceptCounter(as(F), handover, seen(handover));
    expect(await code(s.acceptCounter(as(F), handover, seen(handover)))).toBe(
      "handovers.errors.not-proposed",
    );
  });

  test("a counter replaced since it was seen is not accepted", async () => {
    const elsewhere = { ...input(3 * DAY), safePlaceId: OTHER.toHexString() };
    for (const next of [input(5 * DAY), elsewhere]) {
      await clearDatabase();
      const { s, chat, handover } = await countered();
      await s.counter(as(C), chat, handover, next);
      // The server's read is fresh: what the finder saw is what decides.
      const fresh = await read(handover._id);
      expect(await code(s.acceptCounter(as(F), fresh, seen(handover)))).toBe(
        "handovers.errors.proposal-changed",
      );
      expect((await read(handover._id)).status).toBe("PROPOSED");
    }
  });

  test("a place that is no id is refused, not a crash", async () => {
    const { s, handover } = await countered();
    const bad = { ...seen(handover), safePlaceId: "nope" };
    expect(await code(s.acceptCounter(as(F), handover, bad))).toBe(
      "handovers.errors.proposal-changed",
    );
  });
});

describe("accept", () => {
  test("the claimant cannot accept their own counter, even from a stale read", async () => {
    const { s, handover: before } = await proposed();
    const chat = await mongo.db.conversations.findById(before.conversationId);
    await s.counter(as(C), chat as never, before, input());
    expect(await code(s.accept(as(C), before))).toBe(
      "handovers.errors.not-proposed",
    );
  });

  test("a time or a place changed since it was seen is not accepted", async () => {
    const elsewhere = { ...input(), safePlaceId: OTHER.toHexString() };
    for (const next of [input(5 * DAY), elsewhere]) {
      await clearDatabase();
      const { s, chat, handover } = await proposed();
      await s.propose(as(F), chat, next);
      const fresh = await read(handover._id);
      // Said by the client, or, when it says nothing, read before the change.
      expect(await code(s.accept(as(C), fresh, seen(handover)))).toBe(
        "handovers.errors.proposal-changed",
      );
      expect(await code(s.accept(as(C), handover))).toBe(
        "handovers.errors.proposal-changed",
      );
      expect((await read(handover._id)).status).toBe("PROPOSED");
    }
  });

  test("accepts what was seen, sent or not", async () => {
    const sent = await proposed();
    const made = await sent.s.accept(as(C), sent.handover, seen(sent.handover));
    expect(made.handover.status).toBe("AGREED");
    await clearDatabase();
    const silent = await proposed();
    const other = await silent.s.accept(as(C), silent.handover, {
      at: null,
      safePlaceId: null,
    });
    expect(other.handover.status).toBe("AGREED");
  });
});

describe("the code's validity", () => {
  test("confirms at the expiry, not after it, and a reissue renews it", async () => {
    const { s, handover } = await proposed();
    const first = await s.accept(as(C), handover);
    expect(first.handover.codeExpiresAt).toEqual(at(3 * DAY));
    clock = at(3 * DAY + 1);
    expect(await code(s.confirm(as(F), first.handover, first.code))).toBe(
      "handovers.errors.code-expired",
    );
    // Refused before a try is counted.
    expect(await mongo.db.handoverAttempts.count({})).toBe(0);
    const renewed = await s.reissueCode(as(C), first.handover);
    expect(renewed.handover.codeExpiresAt).toEqual(at(4 * DAY + 1));
    clock = at(4 * DAY + 1);
    const done = await s.confirm(as(F), renewed.handover, renewed.code);
    expect(done.status).toBe("CONFIRMED");
  });

  test("an expiry passed since the read is refused by the write", async () => {
    const { s, handover } = await proposed();
    const agreed = await s.accept(as(C), handover);
    await mongo.db.handovers.updateMany(
      { _id: handover._id },
      { codeExpiresAt: at(-HOUR) },
    );
    expect(await code(s.confirm(as(F), agreed.handover, agreed.code))).toBe(
      "handovers.errors.not-agreed",
    );
  });
});

describe("a document written before counters and expiry", () => {
  test("reads as the finder's proposal: accepted, not as a counter", async () => {
    const { s, handover } = await proposed();
    await makeLegacy(handover._id);
    const old = await read(handover._id);
    expect(await code(s.acceptCounter(as(F), old, seen(old)))).toBe(
      "handovers.errors.not-proposed",
    );
    const made = await s.accept(as(C), old);
    expect(made.handover.status).toBe("AGREED");
  });

  test("its code never expires", async () => {
    const { s, handover } = await proposed();
    const made = await s.accept(as(C), handover);
    await makeLegacy(handover._id);
    clock = at(400 * DAY);
    const done = await s.confirm(as(F), await read(handover._id), made.code);
    expect(done.status).toBe("CONFIRMED");
  });

  test("its place point is the safe place's current one, else null", async () => {
    const { s, handover } = await proposed();
    expect(await s.placeLocation(handover)).toEqual({
      latitude: 4.05,
      longitude: 9.7,
    });
    await makeLegacy(handover._id);
    const old = await read(handover._id);
    expect(await s.placeLocation(old)).toBeNull();
    await mongo.db.safePlaces.create({
      _id: PLACE,
      countryCode: "CM",
      city: "Douala",
      name: "Commissariat",
      kind: "POLICE",
      location: { type: "Point", coordinates: [11.5, 3.8] },
    });
    expect(await service().placeLocation(old)).toEqual({
      latitude: 3.8,
      longitude: 11.5,
    });
  });
});
