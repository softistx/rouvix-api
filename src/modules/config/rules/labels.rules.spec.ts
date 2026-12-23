import { describe, expect, test } from "bun:test";
import { sourceHash } from "@softistx/ai-core/translate";
import type { LabelText, Language } from "../models";
import {
  labelIssues,
  mergedTexts,
  pendingLanguages,
  shownText,
  sourceOf,
  withTranslation,
} from "./labels.rules";

const human = (
  language: Language,
  text: string,
  needsReview = false,
): LabelText => ({ language, text, origin: "HUMAN", needsReview });
const automatic = (
  language: Language,
  text: string,
  from: string,
): LabelText => ({
  language,
  text,
  origin: "AUTOMATIC",
  sourceHash: sourceHash(from),
  needsReview: false,
});

describe("shownText", () => {
  test("the reader's language, else French, else any, else nothing", () => {
    const both = [human("FR", "Vélos"), human("EN", "Bikes")];
    expect(shownText(both, "EN")).toBe("Bikes");
    expect(shownText([human("FR", "Vélos")], "EN")).toBe("Vélos");
    expect(shownText([human("EN", "Bikes")], "FR")).toBe("Bikes");
    expect(shownText([], "FR")).toBe("");
  });
});

describe("sourceOf", () => {
  const both = [human("FR", "Vélos"), human("EN", "Bikes")];

  test("the editor's edited text, else French", () => {
    expect(sourceOf(both, "EN", new Set(["EN"]))?.language).toBe("EN");
    expect(sourceOf(both, "EN")?.language).toBe("FR");
  });

  test("never an automatic text, an outdated one only when alone", () => {
    expect(sourceOf([automatic("FR", "Vélos", "Bikes")], "FR")).toBeUndefined();
    const outdated = human("FR", "Vélos", true);
    expect(sourceOf([outdated, human("EN", "Bikes")], "FR")?.language).toBe(
      "EN",
    );
    expect(sourceOf([outdated], "FR")?.language).toBe("FR");
  });
});

describe("mergedTexts", () => {
  const current = [human("FR", "Vélos"), human("EN", "Bikes")];

  test("a language left out stays, null drops it, a new text is human", () => {
    expect(mergedTexts(current, [], "FR").texts).toEqual(current);
    expect(
      mergedTexts(current, [{ language: "EN", label: null }], "FR").texts,
    ).toEqual([human("FR", "Vélos")]);
    expect(
      mergedTexts(
        [human("FR", "Vélos")],
        [{ language: "EN", label: " Bikes " }],
        "EN",
      ),
    ).toEqual({ texts: current, source: "EN" });
  });

  test("a changed source sends the other human texts to review", () => {
    const { texts } = mergedTexts(
      current,
      [{ language: "FR", label: "Bicyclettes" }],
      "FR",
    );
    expect(texts).toEqual([
      human("FR", "Bicyclettes"),
      human("EN", "Bikes", true),
    ]);
  });

  test("correcting an automatic text sends nothing to review", () => {
    const { texts } = mergedTexts(
      [human("FR", "Vélos"), automatic("EN", "Bike", "Vélos")],
      [{ language: "EN", label: "Bikes" }],
      "EN",
    );
    expect(texts).toEqual(current);
  });

  test("a text stated again while the source stands is reviewed", () => {
    const { texts } = mergedTexts(
      [human("FR", "Vélos"), human("EN", "Bikes", true)],
      [{ language: "EN", label: "Bikes" }],
      "EN",
    );
    expect(texts).toEqual(current);
  });
});

describe("labelIssues", () => {
  test("a language twice, a blank text, nothing left", () => {
    expect(
      labelIssues(
        [],
        [
          { language: "FR", label: "a" },
          { language: "FR", label: "b" },
        ],
      ),
    ).toEqual([
      { path: "labels.1.language", code: "validation.errors.invalid" },
    ]);
    expect(
      labelIssues([human("EN", "a")], [{ language: "FR", label: "  " }]),
    ).toEqual([{ path: "labels.0.label", code: "validation.errors.required" }]);
    expect(
      labelIssues([human("FR", "a")], [{ language: "FR", label: null }]),
    ).toEqual([{ path: "labels", code: "validation.errors.required" }]);
  });
});

describe("pendingLanguages", () => {
  test("the missing ones and the automatic ones made from another text", () => {
    const fr = human("FR", "Vélos");
    expect(pendingLanguages([fr], "FR")).toEqual(["EN"]);
    expect(
      pendingLanguages([fr, automatic("EN", "Bikes", "Vélos")], "FR"),
    ).toEqual([]);
    expect(
      pendingLanguages([fr, automatic("EN", "Bikes", "Vélo")], "FR"),
    ).toEqual(["EN"]);
  });

  test("never a human text, and nothing from an automatic source", () => {
    const fr = human("FR", "Vélos");
    expect(pendingLanguages([fr, human("EN", "Bikes", true)], "FR")).toEqual(
      [],
    );
    expect(pendingLanguages([automatic("FR", "Vélos", "Bikes")], "FR")).toEqual(
      [],
    );
  });
});

describe("withTranslation", () => {
  const answer = {
    source: "FR",
    sourceText: "Vélos",
    target: "EN",
    text: "Bikes",
  } as const;

  test("adds the automatic text", () => {
    expect(withTranslation([human("FR", "Vélos")], answer)).toEqual([
      human("FR", "Vélos"),
      automatic("EN", "Bikes", "Vélos"),
    ]);
  });

  test("null once the source changed or a person wrote the target", () => {
    expect(withTranslation([human("FR", "Vélo")], answer)).toBeNull();
    expect(
      withTranslation([human("FR", "Vélos"), human("EN", "Cycles")], answer),
    ).toBeNull();
  });
});
