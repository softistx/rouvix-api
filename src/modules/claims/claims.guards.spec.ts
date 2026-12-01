import { describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import type { ListingDocument } from "@/modules/listings";
import { rejectOwnListing } from "./claims.guards";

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
