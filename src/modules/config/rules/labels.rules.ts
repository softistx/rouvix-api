import { sourceHash } from "@softistx/ai-core/translate";
import type { FieldIssue } from "@/shared/errors";
import type { LabelText, Language } from "../models";

export const LANGUAGES: readonly Language[] = ["FR", "EN"];

// What a label input states for one language: a text, null to drop it, or
// nothing to leave it as it is.
export interface LabelInput {
  language: Language;
  label?: string | null | undefined;
}

const textIn = (texts: readonly LabelText[], language: Language) =>
  texts.find((entry) => entry.language === language);

// The text shown to a reader: in the request's language, else French, else any.
export const shownText = (
  texts: readonly LabelText[],
  language: Language,
): string =>
  (textIn(texts, language) ?? textIn(texts, "FR") ?? texts[0])?.text ?? "";

// The text the others are translated from: the human one in the language the
// administrator uses if it was just edited, else French, else the first human
// one. An automatic text is never a source; an outdated human one only when
// there is no other.
export function sourceOf(
  texts: readonly LabelText[],
  editor: Language,
  edited: ReadonlySet<Language> = new Set(),
): LabelText | undefined {
  const humans = texts.filter((entry) => entry.origin === "HUMAN");
  const current = humans.filter((entry) => !entry.needsReview);
  const candidates = current.length > 0 ? current : humans;
  return (
    (edited.has(editor) ? textIn(humans, editor) : undefined) ??
    textIn(candidates, "FR") ??
    candidates[0]
  );
}

// One language after the input: the text kept, the new human one, or none.
function stated(
  kept: LabelText | undefined,
  language: Language,
  input: LabelInput | undefined,
): LabelText | undefined {
  if (input === undefined || input.label === undefined) return kept;
  if (input.label === null) return undefined;
  const text = input.label.trim();
  if (kept?.text === text) return kept;
  return { language, text, origin: "HUMAN", needsReview: false };
}

// The texts once `input` is applied, and the language the others are translated
// from. When the source's human text changed, the human texts left as they were
// need review; one stated again while the source stands is reviewed. Adding a
// missing language, or correcting an automatic text, changes no source.
export function mergedTexts(
  current: readonly LabelText[],
  input: readonly LabelInput[],
  editor: Language,
): { texts: LabelText[]; source: Language | undefined } {
  const edited = new Set<Language>();
  const next = LANGUAGES.flatMap((language) => {
    const kept = textIn(current, language);
    const entry = input.find((given) => given.language === language);
    const result = stated(kept, language, entry);
    if (result && result !== kept) edited.add(language);
    return result ? [result] : [];
  });
  const source = sourceOf(next, editor, edited)?.language;
  const sourceChanged =
    source !== undefined &&
    edited.has(source) &&
    textIn(current, source)?.origin === "HUMAN";
  const texts = next.map((entry) => {
    if (entry.origin !== "HUMAN" || edited.has(entry.language)) return entry;
    if (sourceChanged) return { ...entry, needsReview: true };
    const confirmed = input.some(
      (given) => given.language === entry.language && given.label != null,
    );
    return confirmed ? { ...entry, needsReview: false } : entry;
  });
  return { texts, source };
}

// The issues of a label input over the texts it applies to, each on its path: a
// language given twice, a blank text, or nothing left.
export function labelIssues(
  current: readonly LabelText[],
  input: readonly LabelInput[],
): FieldIssue[] {
  const issues: FieldIssue[] = [];
  input.forEach((entry, i) => {
    if (input.findIndex((e) => e.language === entry.language) !== i) {
      issues.push({
        path: `labels.${i}.language`,
        code: "validation.errors.invalid",
      });
    }
    if (typeof entry.label === "string" && entry.label.trim() === "") {
      issues.push({
        path: `labels.${i}.label`,
        code: "validation.errors.required",
      });
    }
  });
  if (mergedTexts(current, input, "FR").texts.length === 0) {
    issues.push({ path: "labels", code: "validation.errors.required" });
  }
  return issues;
}

// The languages to translate from `source`: those with no text, and the
// automatic ones made from a text no current human text holds any more.
export function pendingLanguages(
  texts: readonly LabelText[],
  source: Language,
): Language[] {
  if (textIn(texts, source)?.origin !== "HUMAN") return [];
  const hashes = new Set(
    texts
      .filter((entry) => entry.origin === "HUMAN" && !entry.needsReview)
      .map((entry) => sourceHash(entry.text)),
  );
  hashes.add(sourceHash(textIn(texts, source)?.text ?? ""));
  return LANGUAGES.filter((language) => {
    const entry = textIn(texts, language);
    if (entry === undefined) return true;
    return entry.origin === "AUTOMATIC" && !hashes.has(entry.sourceHash ?? "");
  });
}

// The texts with an answer of the translator, or null when it is no longer
// wanted: the source changed, or a person wrote the target since.
export function withTranslation(
  texts: readonly LabelText[],
  answer: {
    source: Language;
    sourceText: string;
    target: Language;
    text: string;
  },
): LabelText[] | null {
  const { source, sourceText, target, text } = answer;
  if (textIn(texts, source)?.text !== sourceText) return null;
  if (!pendingLanguages(texts, source).includes(target)) return null;
  const automatic: LabelText = {
    language: target,
    text,
    origin: "AUTOMATIC",
    sourceHash: sourceHash(sourceText),
    needsReview: false,
  };
  return LANGUAGES.flatMap((language) => {
    const entry = language === target ? automatic : textIn(texts, language);
    return entry ? [entry] : [];
  });
}
