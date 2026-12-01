import { describe, expect, test } from "bun:test";
import {
  hasBeenPublished,
  isReferenceShaped,
  isTokenShaped,
  itemTypeOf,
  posterPhoto,
  posterText,
  publicUrlOf,
  receiptFacts,
  referenceOf,
  shareLinks,
} from "./documents.rules";

const listing = {
  countryCode: "CM",
  categoryKey: "PHONE",
  documentType: null,
  title: "Téléphone noir perdu",
  description: "Près du marché",
  date: new Date("2026-11-30T00:00:00Z"),
  place: { label: "Marché de test", city: "Douala" },
  public: { maskedNumber: null, holderHint: null },
  photos: [],
} as never;

describe("referenceOf", () => {
  test("pads the number to six digits and keeps a longer one", () => {
    expect(referenceOf("CM", 2026, 123)).toBe("RVX-CM-2026-000123");
    expect(referenceOf("CM", 2026, 1234567)).toBe("RVX-CM-2026-1234567");
  });
  test("what it makes is reference-shaped, other texts are not", () => {
    expect(isReferenceShaped(referenceOf("CM", 2026, 7))).toBe(true);
    for (const bad of [
      "",
      "RVX-CM-2026-12",
      "rvx-cm-2026-000001",
      "RVX-C-2026-000001",
    ])
      expect(isReferenceShaped(bad)).toBe(false);
  });
});

describe("isTokenShaped", () => {
  test("accepts 43 base64url characters only", () => {
    expect(isTokenShaped("a".repeat(43))).toBe(true);
    expect(isTokenShaped("a".repeat(42))).toBe(false);
    expect(isTokenShaped(`${"a".repeat(42)}=`)).toBe(false);
  });
});

describe("receiptFacts", () => {
  test("copies the declared facts, the day as text", () => {
    expect(receiptFacts(listing)).toEqual({
      countryCode: "CM",
      categoryKey: "PHONE",
      documentType: null,
      title: "Téléphone noir perdu",
      description: "Près du marché",
      date: "2026-11-30",
      placeLabel: "Marché de test",
      city: "Douala",
      maskedNumber: null,
      holderHint: null,
    });
  });
  test("the item type is the document type, else the category", () => {
    expect(itemTypeOf(receiptFacts(listing))).toBe("PHONE");
    const doc = { ...(listing as object), documentType: "CNI" } as never;
    expect(itemTypeOf(receiptFacts(doc))).toBe("CNI");
  });
});

describe("hasBeenPublished", () => {
  test("a listing never published has no receipt", () => {
    expect(hasBeenPublished({ publishedAt: null })).toBe(false);
    expect(hasBeenPublished({ publishedAt: new Date() })).toBe(true);
  });
});

describe("posterText", () => {
  test("an object: its title and town", () => {
    expect(posterText(listing, "Perdu")).toBe(
      "Perdu · Téléphone noir perdu · Douala",
    );
  });
  test("an ID document: its type, masked number and holder hint only", () => {
    const doc = {
      documentType: "CNI",
      title: "Document",
      place: { city: "Douala" },
      public: { maskedNumber: "99••••••••", holderHint: "Jean E." },
    } as never;
    expect(posterText(doc, "Trouvé")).toBe(
      "Trouvé · CNI · 99•••••••• · Jean E.",
    );
  });
});

describe("the share links", () => {
  test("the public URL joins the base and the listing", () => {
    expect(publicUrlOf("https://rouvix.test/", "abc")).toBe(
      "https://rouvix.test/listings/abc",
    );
  });
  test("WhatsApp carries text and URL, Facebook the URL, both encoded", () => {
    const links = shareLinks("https://rouvix.test/listings/a b", "Perdu · x");
    expect(links.whatsappUrl).toBe(
      `https://wa.me/?text=${encodeURIComponent("Perdu · x https://rouvix.test/listings/a b")}`,
    );
    expect(links.facebookUrl).toBe(
      `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent("https://rouvix.test/listings/a b")}`,
    );
  });
});

describe("posterPhoto", () => {
  const key = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  test("an object's first clear photo, as it is", () => {
    const photos = [
      { key: key(1), status: "READY", blurredKey: key(9) },
      { key: key(2), status: "READY", blurredKey: null },
    ];
    expect(posterPhoto({ documentType: null, photos } as never)).toEqual({
      key: key(2),
      blurred: false,
    });
  });
  test("an ID document's is the blurred copy, never its own key", () => {
    const photos = [{ key: key(1), status: "READY", blurredKey: key(9) }];
    expect(posterPhoto({ documentType: "CNI", photos } as never)).toEqual({
      key: key(9),
      blurred: true,
    });
  });
  test("none ready, none shown", () => {
    const photos = [{ key: key(1), status: "PENDING", blurredKey: null }];
    expect(posterPhoto({ documentType: null, photos } as never)).toBeNull();
  });
});
