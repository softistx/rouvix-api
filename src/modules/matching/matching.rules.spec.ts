import { describe, expect, test } from "bun:test";
import {
  DEFAULT_TUNING,
  isCandidate,
  type Matchable,
  sameDocument,
  scoreOf,
  statusOf,
  tuningIssues,
} from "./matching.rules";

const W = DEFAULT_TUNING.weights;

const listing = (over: Partial<Matchable> = {}): Matchable => ({
  categoryKey: "PHONE",
  documentType: null,
  countryCode: "CM",
  date: new Date("2026-11-20T00:00:00.000Z"),
  title: "Téléphone noir",
  description: "Perdu près du marché",
  attributes: { colours: ["noir"], brand: "Marque d'essai", marks: null },
  place: {
    label: "Marché de test",
    point: { type: "Point", coordinates: [9.70456, 4.05123] },
    radiusM: 500,
    keptAt: null,
    city: null,
  },
  idNumberHash: null,
  public: { maskedNumber: null, holderHint: null },
  embedding: null,
  ...over,
});

const found = (over: Partial<Matchable> = {}) =>
  listing({
    place: {
      label: "x",
      point: { type: "Point", coordinates: [9.70456, 4.05123] },
      radiusM: null,
      keptAt: "WITH_FINDER",
      city: null,
    },
    ...over,
  });

// A point moved north by about `metres`.
const moved = (metres: number): Matchable["place"] => ({
  ...found().place,
  point: { type: "Point", coordinates: [9.70456, 4.05123 + metres / 111_320] },
});

const vector = (...values: number[]) => ({
  model: "fake",
  textHash: "a".repeat(64),
  vector: values,
});

describe("candidates", () => {
  test("the same country, category and document type", () => {
    expect(isCandidate(listing(), found())).toBe(true);
    expect(isCandidate(listing(), found({ categoryKey: "KEYS" }))).toBe(false);
    expect(isCandidate(listing(), found({ countryCode: "GA" }))).toBe(false);
    expect(
      isCandidate(
        listing({ categoryKey: "DOCUMENT", documentType: "CNI" }),
        found({ categoryKey: "DOCUMENT", documentType: "PASSPORT" }),
      ),
    ).toBe(false);
  });

  test("the found point lies within the loss area plus two kilometres", () => {
    expect(isCandidate(listing(), found({ place: moved(2_400) }))).toBe(true);
    expect(isCandidate(listing(), found({ place: moved(2_600) }))).toBe(false);
  });

  test("found on or after the loss, minus two days", () => {
    const day = (n: number) => new Date(Date.UTC(2026, 10, 20 + n));
    expect(isCandidate(listing(), found({ date: day(-2) }))).toBe(true);
    expect(isCandidate(listing(), found({ date: day(-3) }))).toBe(false);
    expect(isCandidate(listing(), found({ date: day(40) }))).toBe(true);
  });
});

describe("the score", () => {
  test("an ID document with the same number hash scores 1, wherever and whenever", () => {
    const hash = "b".repeat(64);
    const lost = listing({
      categoryKey: "DOCUMENT",
      documentType: "CNI",
      idNumberHash: hash,
    });
    const far = found({
      categoryKey: "DOCUMENT",
      documentType: "CNI",
      idNumberHash: hash,
      date: new Date("2027-05-01"),
      place: moved(300_000),
    });
    expect(sameDocument(lost, far)).toBe(true);
    expect(scoreOf(lost, far, W)).toEqual({
      score: 1,
      reasons: ["ID_NUMBER", "CATEGORY"],
    });
  });

  test("another hash, or none, is no proof: the masked fields and the place decide", () => {
    const lost = listing({
      categoryKey: "DOCUMENT",
      documentType: "CNI",
      idNumberHash: "b".repeat(64),
      public: { maskedNumber: "99••••••••", holderHint: "Jean E." },
    });
    const same = found({
      categoryKey: "DOCUMENT",
      documentType: "CNI",
      idNumberHash: "c".repeat(64),
      public: { maskedNumber: "99••••••••", holderHint: "Jean E." },
    });
    const other = found({
      categoryKey: "DOCUMENT",
      documentType: "CNI",
      public: { maskedNumber: "12••••••••", holderHint: "Paul D." },
    });
    expect(sameDocument(lost, same)).toBe(false);
    expect(scoreOf(lost, same, W)?.score).toBe(1);
    expect(scoreOf(lost, same, W)?.reasons).not.toContain("ID_NUMBER");
    expect(scoreOf(lost, other, W)?.score).toBeLessThan(0.6);
  });

  test("an ID document's title and description are never compared", () => {
    const base = {
      categoryKey: "DOCUMENT",
      documentType: "CNI",
      public: { maskedNumber: null, holderHint: null },
    };
    const a = scoreOf(
      listing({ ...base, title: "carte de Jean Pierre Essai" }),
      found({ ...base, title: "carte de Jean Pierre Essai" }),
      W,
    );
    const b = scoreOf(
      listing({ ...base, title: "x one" }),
      found({ ...base, title: "y two" }),
      W,
    );
    expect(a).toEqual(b);
  });

  test("text: the cosine of the vectors of one model, else the words", () => {
    const same = scoreOf(
      listing({ embedding: vector(1, 0, 0) }),
      found({ embedding: vector(1, 0, 0) }),
      W,
    );
    const apart = scoreOf(
      listing({ embedding: vector(1, 0, 0) }),
      found({ embedding: vector(0, 1, 0) }),
      W,
    );
    expect(same?.reasons).toContain("TEXT");
    expect(apart?.reasons).not.toContain("TEXT");
    expect((same?.score ?? 0) - (apart?.score ?? 0)).toBeCloseTo(0.4, 2);
    // Another model's vectors are not compared: the words are.
    const mixed = scoreOf(
      listing({ embedding: vector(1, 0, 0) }),
      found({ embedding: { ...vector(0, 1, 0), model: "other" } }),
      W,
    );
    expect(mixed?.reasons).toContain("TEXT");
  });

  test("text without any vector: the overlap of the words", () => {
    const alike = scoreOf(listing(), found(), W);
    const unlike = scoreOf(
      listing(),
      found({ title: "Clé rouillée", description: "sur un banc" }),
      W,
    );
    expect(alike?.reasons).toContain("TEXT");
    expect(unlike?.reasons).not.toContain("TEXT");
    expect(alike?.score).toBeGreaterThan(unlike?.score ?? 1);
  });

  test("distance: 1 at the point, 0 at the edge of the loss area plus 2 km", () => {
    const at = scoreOf(listing(), found(), {
      ...W,
      text: 0,
      attributes: 0,
      date: 0,
    });
    const edge = scoreOf(listing(), found({ place: moved(2_499) }), {
      ...W,
      text: 0,
      attributes: 0,
      date: 0,
    });
    expect(at?.score).toBe(1);
    expect(edge?.score).toBeLessThan(0.01);
  });

  test("date: 1 within the slack, falling to 0 thirty days after the loss", () => {
    const only = { text: 0, distance: 0, attributes: 0, date: 1 };
    const day = (n: number) => new Date(Date.UTC(2026, 10, 20 + n));
    expect(scoreOf(listing(), found({ date: day(0) }), only)?.score).toBe(1);
    expect(scoreOf(listing(), found({ date: day(-2) }), only)?.score).toBe(1);
    expect(scoreOf(listing(), found({ date: day(15) }), only)?.score).toBe(0.5);
    expect(scoreOf(listing(), found({ date: day(60) }), only)?.score).toBe(0);
  });

  test("attributes: colours, brand and marks compared where both sides give them", () => {
    const only = { text: 0, distance: 0, date: 0, attributes: 1 };
    const same = scoreOf(listing(), found(), only);
    const unlike = scoreOf(
      listing(),
      found({
        attributes: { colours: ["rouge"], brand: "Autre", marks: null },
      }),
      only,
    );
    expect(same?.score).toBe(1);
    expect(unlike?.score).toBe(0);
  });

  test("a part nobody could compare leaves the sum: the others are scaled up", () => {
    const bare = { colours: [], brand: null, marks: null };
    const scored = scoreOf(
      listing({ attributes: bare }),
      found({ attributes: bare }),
      W,
    );
    expect(scored?.reasons).not.toContain("ATTRIBUTES");
    expect(scored?.score).toBe(1);
  });

  test("a pair that is no candidate has no score", () => {
    expect(scoreOf(listing(), found({ categoryKey: "KEYS" }), W)).toBeNull();
  });

  test("the weights count: the threshold decides", () => {
    const pair = [
      listing({ attributes: { colours: ["noir"], brand: null, marks: null } }),
      found({
        title: "Clé",
        description: "banc",
        attributes: { colours: ["noir"], brand: null, marks: null },
      }),
    ] as const;
    const byText = scoreOf(...pair, {
      ...W,
      text: 1,
      distance: 0,
      date: 0,
      attributes: 0,
    });
    const byPlace = scoreOf(...pair, {
      ...W,
      text: 0,
      distance: 1,
      date: 0,
      attributes: 0,
    });
    expect(byText?.score).toBe(0);
    expect(byPlace?.score).toBe(1);
  });
});

describe("tuning", () => {
  test("the defaults are the owner's: 0.6 and 0.40 / 0.25 / 0.15 / 0.20", () => {
    expect(DEFAULT_TUNING).toEqual({
      threshold: 0.6,
      weights: { text: 0.4, distance: 0.25, date: 0.15, attributes: 0.2 },
    });
    expect(tuningIssues(DEFAULT_TUNING)).toEqual([]);
  });

  test("a threshold out of range and weights not adding up to 1 are refused", () => {
    expect(
      tuningIssues({ threshold: 0, weights: DEFAULT_TUNING.weights }),
    ).toEqual([
      { path: "input.threshold", code: "validation.errors.out-of-range" },
    ]);
    expect(
      tuningIssues({
        threshold: 0.5,
        weights: { ...DEFAULT_TUNING.weights, text: 0.5 },
      }),
    ).toEqual([{ path: "input.weights", code: "validation.errors.invalid" }]);
  });
});

describe("status", () => {
  test("a claimed match reads claimed, else the side's own state", () => {
    expect(statusOf({ claimedAt: null }, "SEEN")).toBe("SEEN");
    expect(statusOf({ claimedAt: new Date() }, "NEW")).toBe("CLAIMED");
  });
});
