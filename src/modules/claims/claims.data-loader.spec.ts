import { beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase, resetConfig } from "~/db";
import { foundContent, listingsAs } from "~/listings";
import { claimedListingLoader } from "./claims.data-loader";

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});

describe("claimedListingLoader", () => {
  test("answers each public listing, and null for any other", async () => {
    const me = await listingsAs(kit);
    const declare = (publish: boolean) =>
      me.listings.declare(
        me.viewer,
        { ...foundContent(), kind: "FOUND", publish },
        null,
      );
    const open = await declare(true);
    const draft = await declare(false);
    const loader = claimedListingLoader(me.listings);
    const found = await Promise.all(
      [draft._id, new ObjectId(), open._id].map((id) => loader.load(id)),
    );
    expect(found.map((l) => l?._id.toHexString() ?? null)).toEqual([
      null,
      null,
      open._id.toHexString(),
    ]);
  });
});
