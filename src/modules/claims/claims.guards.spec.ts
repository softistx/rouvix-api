import { describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import type { ListingDocument } from "@/modules/listings";
import type { Throttle } from "@/throttle";
import { rejectOwnListing, throttleClaimWrite } from "./claims.guards";

const viewer = { id: "acc-1" } as Viewer;
const listing = (over: object) =>
  ({ authorId: "acc-2", orgId: null, ...over }) as ListingDocument;
const access = (agent: boolean) =>
  ({ access: { isOrgAgent: async () => agent } }) as never;

describe("rejectOwnListing", () => {
  test("refuses the listing's author", async () => {
    const error = await rejectOwnListing(
      access(false),
      viewer,
      listing({ authorId: "acc-1" }),
    ).catch((caught) => caught);
    expect(error.extensions.code).toBe("claims.errors.own-listing");
  });

  test("refuses an agent of the listing's organisation", async () => {
    const error = await rejectOwnListing(
      access(true),
      viewer,
      listing({ orgId: new ObjectId() }),
    ).catch((caught) => caught);
    expect(error.extensions.code).toBe("claims.errors.own-listing");
  });

  test("lets any other account through", async () => {
    await rejectOwnListing(access(false), viewer, listing({}));
  });
});

const verdict = (allowed: boolean): Throttle => ({
  take: async () => ({ allowed, retryAfter: 90 }),
});

describe("throttleClaimWrite", () => {
  test("counts the account in the claim-write scope", async () => {
    const taken: [string, string][] = [];
    await throttleClaimWrite(
      {
        throttle: {
          take: async (scope, key) => {
            taken.push([scope, key]);
            return { allowed: true, retryAfter: 0 };
          },
        },
      },
      "acc-1",
    );
    expect(taken).toEqual([["claim-write", "acc-1"]]);
  });

  test("a spent budget is throttle.errors.too-many with the wait", async () => {
    const error = await throttleClaimWrite(
      { throttle: verdict(false) },
      "acc-1",
    ).catch((caught) => caught);
    expect(error.extensions.code).toBe("throttle.errors.too-many");
    expect(error.extensions.params).toEqual({ retryAfter: 90, minutes: 2 });
  });
});
