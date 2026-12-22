import { beforeEach, describe, expect, test } from "bun:test";
import { mongo } from "@/config/db";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase, resetConfig } from "~/db";
import { foundContent, listingsAs, lostContent, photoOf } from "~/listings";
import { refusal } from "~/refusals";

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});

const KEY = "0b7a4d1e-6c2f-4f5a-9d3b-2a1c8e7f6b50";
const lost = (clientKey: string) => ({
  ...lostContent(),
  kind: "LOST" as const,
  publish: true,
  clientKey,
});
const stored = () => mongo.db.listings.count({});

describe("declare with a client key", () => {
  test("sent again it answers the first listing, whatever it now says", async () => {
    const me = await listingsAs(kit);
    const first = await me.listings.declare(me.viewer, lost(KEY), null);
    const again = await me.listings.declare(
      me.viewer,
      {
        ...foundContent(),
        kind: "FOUND",
        publish: false,
        clientKey: KEY.toUpperCase(),
      },
      null,
    );
    expect(again._id).toEqual(first._id);
    expect(again).toMatchObject({
      kind: "LOST",
      title: first.title,
      version: first.version,
    });
    expect(await stored()).toBe(1);
  });

  test("two sends at once write one listing, a photo and all", async () => {
    const me = await listingsAs(kit);
    const key = await photoOf(kit, me.token);
    const input = { ...lost(KEY), photoKeys: [key] };
    const [one, two] = await Promise.all([
      me.listings.declare(me.viewer, input, null),
      me.listings.declare(me.viewer, input, null),
    ]);
    expect(two._id).toEqual(one._id);
    expect(await stored()).toBe(1);
    await kit.auth.background.settled();
  });

  test("the key is each author's own, and none is needed", async () => {
    const me = await listingsAs(kit);
    const other = await listingsAs(kit, 2);
    const mine = await me.listings.declare(me.viewer, lost(KEY), null);
    const theirs = await other.listings.declare(other.viewer, lost(KEY), null);
    expect(theirs._id).not.toEqual(mine._id);
    const bare = { ...lostContent(), kind: "LOST" as const };
    await me.listings.declare(me.viewer, bare, null);
    await me.listings.declare(me.viewer, bare, null);
    expect(await stored()).toBe(4);
  });

  test("the key of a removed listing is not found and declares nothing", async () => {
    const me = await listingsAs(kit);
    const first = await me.listings.declare(me.viewer, lost(KEY), null);
    await mongo.db.listings.update(first._id.toHexString(), {
      status: "REMOVED",
    });
    const error = await refusal(
      me.listings.declare(me.viewer, lost(KEY), null),
    );
    expect(error.extensions["code"]).toBe("listings.errors.listing-not-found");
    expect(await stored()).toBe(1);
  });
});
