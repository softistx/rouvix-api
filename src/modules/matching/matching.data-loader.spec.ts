import { beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { mongo } from "@/config/db";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase, resetConfig } from "~/db";
import { foundContent, listingsAs, lostContent } from "~/listings";
import { matchCountLoader } from "./matching.data-loader";
import { MatchesService } from "./services";

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});

const scored = { score: 0.8, reasons: ["CATEGORY" as const] };
const matchesService = () =>
  new MatchesService(mongo, () => new Date(kit.clock.now()));

describe("matchCountLoader", () => {
  test("counts each side's matches that are not dismissed and still public", async () => {
    const me = await listingsAs(kit);
    const declare = (kind: "LOST" | "FOUND", publish = true) =>
      me.listings.declare(
        me.viewer,
        {
          ...(kind === "LOST" ? lostContent() : foundContent()),
          kind,
          publish,
        },
        null,
      );
    const lost = await declare("LOST");
    const lonely = await declare("LOST");
    const found = await declare("FOUND");
    const dismissed = await declare("FOUND");
    const draft = await declare("FOUND", false);
    const matches = matchesService();
    for (const other of [found, dismissed, draft]) {
      await matches.create(lost._id, other._id, scored);
    }
    await mongo.db.matches.raw.updateOne(
      { foundId: dismissed._id },
      { $set: { lost: "DISMISSED" } },
    );
    const loader = matchCountLoader(mongo);
    expect(
      await Promise.all(
        [lost, lonely, found, dismissed].map((l) => loader.load(l)),
      ),
    ).toEqual([1, 0, 1, 1]);
    expect((await matches.forListing(lost)).length).toBe(1);
  });

  test("goes past the 50 matchesFor lists", async () => {
    const me = await listingsAs(kit);
    const lost = await me.listings.declare(
      me.viewer,
      { ...lostContent(), kind: "LOST", publish: true },
      null,
    );
    const found = await me.listings.declare(
      me.viewer,
      { ...foundContent(), kind: "FOUND", publish: true },
      null,
    );
    const { _id, id: _, ...copy } = found;
    const others = Array.from({ length: 51 }, () => new ObjectId());
    await mongo.db.listings.raw.insertMany(
      others.map((id) => ({ ...copy, _id: id })),
    );
    const matches = matchesService();
    for (const id of others) await matches.create(lost._id, id, scored);
    expect(await matchCountLoader(mongo).load(lost)).toBe(51);
    expect((await matches.forListing(lost)).length).toBe(50);
  });
});
