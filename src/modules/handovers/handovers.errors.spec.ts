import { describe, expect, test } from "bun:test";
import {
  alreadyAgreed,
  alreadyReviewed,
  codeAttempts,
  codeExpired,
  codeInvalid,
  codeNotIssued,
  codes,
  notAgreed,
  notClaimant,
  notConfirmed,
  notFinder,
  notProposed,
  proposalChanged,
  reviewClosed,
} from "./handovers.errors";

const shape = (error: ReturnType<typeof notAgreed>) => ({
  code: error.extensions["code"],
  status: (error.extensions["http"] as { status: number }).status,
  params: error.extensions["params"],
});

describe("handovers errors", () => {
  test("each refusal carries its code, status and params", () => {
    expect(shape(codeInvalid(3))).toEqual({
      code: "handovers.errors.code-invalid",
      status: 403,
      params: { remaining: 3 },
    });
    expect(shape(codeAttempts())).toMatchObject({
      code: "handovers.errors.code-attempts",
      status: 403,
    });
    const table: [() => ReturnType<typeof notAgreed>, string, number][] = [
      [notAgreed, "not-agreed", 409],
      [notProposed, "not-proposed", 409],
      [alreadyAgreed, "already-agreed", 409],
      [notFinder, "not-finder", 403],
      [notClaimant, "not-claimant", 403],
      [notConfirmed, "not-confirmed", 409],
      [reviewClosed, "review-closed", 409],
      [alreadyReviewed, "already-reviewed", 409],
      [codeExpired, "code-expired", 409],
      [codeNotIssued, "code-not-issued", 409],
      [proposalChanged, "proposal-changed", 409],
    ];
    for (const [build, slug, status] of table) {
      expect(shape(build())).toMatchObject({
        code: `handovers.errors.${slug}`,
        status,
      });
    }
  });

  test("the inventory lists every code once", () => {
    expect(new Set(codes).size).toBe(13);
  });
});
