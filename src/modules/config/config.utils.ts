import type { Language } from "./models";

// The label language of a request's locale.
export const languageOf = (locale: string): Language =>
  locale === "en" ? "EN" : "FR";
