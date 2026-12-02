import { describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { PostersService } from "./posters.service";

const photo = (n: number, blurred: boolean) => ({
  key: `00000000-0000-4000-8000-00000000000${n}`,
  status: "READY",
  blurredKey: blurred ? `00000000-0000-4000-8000-00000000009${n}` : null,
});

const listing = (over: object = {}) =>
  ({
    _id: new ObjectId(),
    kind: "LOST",
    documentType: null,
    title: "Sac noir",
    place: { city: "Douala" },
    public: { maskedNumber: null, holderHint: null },
    photos: [photo(1, false)],
    ...over,
  }) as never;

describe("of", () => {
  test("the text, the first photo, the URL and the share links", () => {
    const l = listing();
    const poster = new PostersService("https://rouvix.test").of(l);
    expect(poster.url).toBe(
      `https://rouvix.test/listings/${(l as { _id: ObjectId })._id.toHexString()}`,
    );
    expect(poster.text).toContain("Sac noir · Douala");
    expect(poster.photoKey).toBe(photo(1, false).key);
    expect(poster.photoBlurred).toBe(false);
    expect(poster.whatsappUrl).toContain(encodeURIComponent(poster.url));
    expect(poster.facebookUrl).toContain(encodeURIComponent(poster.url));
  });

  test("an ID document's photo is the blurred copy, never its own key", () => {
    const l = listing({
      documentType: "CNI",
      title: "Document",
      photos: [photo(1, true)],
      public: { maskedNumber: "99••••••••", holderHint: "Jean E." },
    });
    const poster = new PostersService("https://rouvix.test").of(l);
    expect(poster.photoKey).toBe(photo(1, true).blurredKey as string);
    expect(poster.photoBlurred).toBe(true);
    expect(poster.text).not.toContain("Document");
    expect(poster.text).toContain("99••••••••");
  });
});
