import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mongo } from "@/config/db";
import { type AuthApp, authApp } from "~/auth";
import { codeOf } from "~/codes";
import { clearDatabase, resetConfig } from "~/db";
import { graphql } from "~/generated/graphql";
import { listingsAs, lostContent, photoOf } from "~/listings";
import { FAKE_CNI, fakeCniLines } from "~/ocr";
import { memoryThrottle } from "~/throttle";

// The loss receipt, its public check and the poster (spec §5.14, §8).

const RECEIPT = graphql(`
  mutation DocsReceipt($listingId: ID!) {
    lossReceipt(listingId: $listingId) {
      reference issuedAt declaration verificationToken
      facts { countryCode categoryKey title date placeLabel maskedNumber holderHint }
    }
  }
`);
const CHECK = graphql(`
  query DocsCheck($reference: String!, $token: String!) {
    verifyReceipt(reference: $reference, token: $token) {
      valid issuedOn itemType
    }
  }
`);
const POSTER = graphql(`
  query DocsPoster($listingId: ID!) {
    posterData(listingId: $listingId) {
      text photoKey photoBlurred url whatsappUrl facebookUrl
    }
  }
`);

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});
afterEach(async () => {
  await kit.auth.background.settled();
});

const lost = async (n = 1) => {
  const me = await listingsAs(kit, n);
  const listing = await me.listings.declare(
    me.viewer,
    { ...lostContent(), kind: "LOST", publish: true },
    null,
  );
  return { me, id: listing._id.toHexString() };
};

describe("lossReceipt", () => {
  test("the author gets the receipt and its token once; a stranger gets a 404", async () => {
    const { me, id } = await lost();
    const first = await kit
      .client(me.token)
      .query(RECEIPT, { variables: { listingId: id } });
    expect(first.errors).toBeUndefined();
    expect(first.data?.lossReceipt.reference).toMatch(/^RVX-CM-\d{4}-\d{6}$/);
    expect(first.data?.lossReceipt.declaration).toContain("rouvix");
    expect(first.data?.lossReceipt.verificationToken).toHaveLength(43);
    const again = await kit
      .client(me.token)
      .query(RECEIPT, { variables: { listingId: id } });
    expect(again.data?.lossReceipt.reference).toBe(
      first.data?.lossReceipt.reference as string,
    );
    expect(again.data?.lossReceipt.verificationToken).toBeNull();
    const stranger = await listingsAs(kit, 2);
    const refused = await kit
      .client(stranger.token)
      .query(RECEIPT, { variables: { listingId: id } });
    expect(codeOf(refused)).toBe("listings.errors.listing-not-found");
  });
});

describe("verifyReceipt", () => {
  test("a visitor learns valid, the day and the type, and nothing of the owner", async () => {
    const { me, id } = await lost();
    const receipt = (
      await kit
        .client(me.token)
        .query(RECEIPT, { variables: { listingId: id } })
    ).data?.lossReceipt;
    const variables = {
      reference: receipt?.reference as string,
      token: receipt?.verificationToken as string,
    };
    const ok = await kit.client().query(CHECK, { variables });
    expect(ok.data?.verifyReceipt).toEqual({
      valid: true,
      issuedOn: new Date().toISOString().slice(0, 10),
      itemType: "PHONE",
    });
    const wrong = await kit
      .client()
      .query(CHECK, { variables: { ...variables, token: "A".repeat(43) } });
    expect(wrong.data?.verifyReceipt.valid).toBe(false);
    const text = JSON.stringify(ok);
    for (const secret of [me.viewer.id, "Téléphone noir", "Marché", "+237"])
      expect(text).not.toContain(secret);
  });

  test("past its budget the check is a 429, counted per address", async () => {
    const throttle = memoryThrottle(2, 60);
    const limited = authApp({ throttle });
    const variables = {
      reference: "RVX-CM-2026-000001",
      token: "A".repeat(43),
    };
    const as = limited.client();
    expect((await as.query(CHECK, { variables })).errors).toBeUndefined();
    expect((await as.query(CHECK, { variables })).errors).toBeUndefined();
    expect(codeOf(await as.query(CHECK, { variables }))).toBe(
      "throttle.errors.too-many",
    );
    expect(throttle.keys()).toEqual(["receipt-check:unknown"]);
  });
});

describe("posterData", () => {
  test("a visitor reads the text and the share links, no private field", async () => {
    const { me, id } = await lost();
    const poster = await kit
      .client()
      .query(POSTER, { variables: { listingId: id } });
    expect(poster.errors).toBeUndefined();
    expect(poster.data?.posterData.url).toContain(`/listings/${id}`);
    expect(poster.data?.posterData.whatsappUrl).toContain("wa.me");
    const text = JSON.stringify(poster);
    for (const secret of [me.viewer.id, "4.05123", "9.70456", "+237"])
      expect(text).not.toContain(secret);
  });
});

describe("a lost ID document", () => {
  test("neither the receipt nor the poster carries the full number or the holder", async () => {
    kit.ocr.answer(fakeCniLines());
    const me = await listingsAs(kit);
    const key = await photoOf(kit, me.token);
    const declared = await me.listings.declare(
      me.viewer,
      {
        ...lostContent({
          categoryKey: "DOCUMENT",
          documentType: "CNI",
          title: "CNI perdue",
          photoKeys: [key],
        }),
        kind: "LOST",
        publish: true,
      },
      null,
    );
    await kit.auth.background.settled();
    const listingId = declared._id.toHexString();
    const receipt = await kit
      .client(me.token)
      .query(RECEIPT, { variables: { listingId } });
    expect(receipt.errors).toBeUndefined();
    const poster = await kit
      .client()
      .query(POSTER, { variables: { listingId } });
    expect(poster.errors).toBeUndefined();
    const stored = await mongo.db.receipts.findFirst({
      listingId: declared._id,
    });
    const everything = JSON.stringify([receipt, poster, stored?.facts]);
    for (const secret of [
      FAKE_CNI.number,
      FAKE_CNI.surname,
      FAKE_CNI.givenNames,
      key,
    ])
      expect(everything).not.toContain(secret);
  });
});
