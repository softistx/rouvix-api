import { describe, expect, test } from "bun:test";
import {
  alreadyClaimed,
  claimLimit,
  claimLocked,
  claimNotFound,
  claimNotOpen,
  claimNotPending,
  codes,
  dailyLimit,
  ownListing,
  proofFailed,
} from "./claims.errors";

const shape = (error: ReturnType<typeof ownListing>) => ({
  code: error.extensions["code"],
  http: error.extensions["http"],
  params: error.extensions["params"],
});

describe("claims errors", () => {
  test("each refusal carries its code, status and params", () => {
    expect(shape(ownListing())).toEqual({
      code: "claims.errors.own-listing",
      http: { status: 403 },
      params: undefined,
    });
    expect(shape(claimLimit(3))).toMatchObject({
      code: "claims.errors.limit",
      http: { status: 409 },
      params: { limit: 3 },
    });
    expect(shape(dailyLimit(5, 90))).toMatchObject({
      code: "claims.errors.daily-limit",
      http: { status: 429 },
      params: { limit: 5, retryAfter: 90, minutes: 2 },
    });
    expect(shape(claimLocked())).toMatchObject({
      code: "claims.errors.locked",
      http: { status: 403 },
    });
    expect(shape(proofFailed(2))).toMatchObject({
      code: "claims.errors.proof-failed",
      http: { status: 403 },
      params: { remaining: 2 },
    });
    expect(shape(claimNotOpen())).toMatchObject({
      code: "claims.errors.not-open",
      http: { status: 409 },
    });
    expect(shape(alreadyClaimed())).toMatchObject({
      code: "claims.errors.already-claimed",
      http: { status: 409 },
    });
    expect(shape(claimNotFound())).toMatchObject({
      code: "claims.errors.claim-not-found",
      http: { status: 404 },
    });
    expect(shape(claimNotPending("ACCEPTED"))).toMatchObject({
      code: "claims.errors.not-pending",
      http: { status: 409 },
      params: { status: "ACCEPTED" },
    });
  });

  test("the inventory lists all nine", () => {
    expect(codes).toHaveLength(9);
    expect(codes).toContain("claims.errors.proof-failed");
  });
});
