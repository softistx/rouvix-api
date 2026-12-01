import { beforeEach, describe, expect, test } from "bun:test";
import { mongo } from "@/config/db";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase, resetConfig } from "~/db";
import { foundContent, listingsAs, lostContent } from "~/listings";
import { hashToken } from "../documents.utils";

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});

const lostListing = async (publish = true) => {
  const me = await listingsAs(kit);
  const listing = await me.listings.declare(
    me.viewer,
    { ...lostContent(), kind: "LOST", publish },
    null,
  );
  return { me, listing };
};

describe("issue", () => {
  test("numbers the receipt, returns the token once and keeps only its hash", async () => {
    const { me, listing } = await lostListing();
    const receipt = await me.services.receipts.issue(me.viewer, listing);
    const year = new Date().getUTCFullYear();
    expect(receipt.reference).toBe(`RVX-CM-${year}-000001`);
    const token = receipt.verificationToken as string;
    expect(token).toHaveLength(43);
    const stored = await mongo.db.receipts.findFirst({
      listingId: listing._id,
    });
    expect(stored?.tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(stored)).not.toContain(token);
  });

  test("a second call returns the same receipt, without a new number or token", async () => {
    const { me, listing } = await lostListing();
    const first = await me.services.receipts.issue(me.viewer, listing);
    const again = await me.services.receipts.issue(me.viewer, listing);
    expect(again.reference).toBe(first.reference);
    expect(again.verificationToken).toBeNull();
    expect(await mongo.db.receipts.count({})).toBe(1);
  });

  test("parallel first calls leave one receipt and one token", async () => {
    const { me, listing } = await lostListing();
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        me.services.receipts.issue(me.viewer, listing),
      ),
    );
    expect(await mongo.db.receipts.count({})).toBe(1);
    expect(new Set(results.map((r) => r.reference)).size).toBe(1);
    expect(results.filter((r) => r.verificationToken !== null)).toHaveLength(1);
  });

  test("a found item and a draft have no receipt", async () => {
    const me = await listingsAs(kit);
    const found = await me.listings.declare(
      me.viewer,
      { ...foundContent(), kind: "FOUND", publish: true },
      null,
    );
    const refused = await me.services.receipts
      .issue(me.viewer, found)
      .catch((e) => e);
    expect(refused.extensions.code).toBe("documents.errors.not-lost");
    const { listing: draft } = await lostListing(false);
    const early = await me.services.receipts
      .issue(me.viewer, draft)
      .catch((e) => e);
    expect(early.extensions.code).toBe("documents.errors.not-published");
  });
});

describe("verify", () => {
  test("the right token is valid: the day and the type, nothing else", async () => {
    const { me, listing } = await lostListing();
    const receipt = await me.services.receipts.issue(me.viewer, listing);
    const check = await me.services.receipts.verify(
      receipt.reference,
      receipt.verificationToken as string,
    );
    expect(check).toEqual({
      valid: true,
      issuedOn: new Date().toISOString().slice(0, 10),
      itemType: "PHONE",
    });
  });

  test("a wrong token, an unknown reference and a malformed text are all invalid", async () => {
    const { me, listing } = await lostListing();
    const receipt = await me.services.receipts.issue(me.viewer, listing);
    const token = receipt.verificationToken as string;
    const invalid = { valid: false, issuedOn: null, itemType: null } as const;
    const { verify } = me.services.receipts;
    const run = (reference: string, t: string) =>
      verify.call(me.services.receipts, reference, t);
    expect(await run(receipt.reference, "A".repeat(43))).toEqual(invalid);
    expect(await run("RVX-CM-2026-999999", token)).toEqual(invalid);
    expect(await run("nope", token)).toEqual(invalid);
    expect(await run(receipt.reference, "short")).toEqual(invalid);
  });
});
