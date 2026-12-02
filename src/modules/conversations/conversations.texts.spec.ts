import { describe, expect, test } from "bun:test";
import { anonymousName, scamNotice } from "./conversations.texts";

describe("conversation texts", () => {
  test("the notice and the fallback name follow the locale, French by default", () => {
    expect(scamNotice("en")).toContain("Never pay");
    expect(scamNotice("fr")).toContain("Ne payez jamais");
    expect(scamNotice("de")).toBe(scamNotice("fr"));
    expect(anonymousName("en")).toBe("Rouvix user");
    expect(anonymousName("fr")).toBe("Utilisateur Rouvix");
  });
});
