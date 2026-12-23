import { describe, expect, test } from "bun:test";
import { NOTIFICATION_KINDS } from "./notifications.catalogue";
import { SENTENCES } from "./notifications.texts";

describe("SENTENCES", () => {
  test.each(["fr", "en"] as const)(
    "names every kind in %s, with no placeholder for item detail",
    (language) => {
      for (const kind of NOTIFICATION_KINDS) {
        expect(SENTENCES[language][kind]).not.toBe("");
        expect(SENTENCES[language][kind]).not.toContain("{");
      }
    },
  );
});
