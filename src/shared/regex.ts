// `text` as a regular expression's literal: every character that means
// something to a pattern is escaped, so a search for `a.b` never matches `axb`.
export const escapeRegex = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
