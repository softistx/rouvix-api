import { DAY_MS } from "@/shared/dates";

// The start of the day's window a claim counts in: 24 hours before `now`.
export const dayWindowStart = (now: Date) => new Date(now.getTime() - DAY_MS);

// Seconds until the oldest claim of the window leaves it, at least one.
export const secondsUntilFree = (oldest: Date, now: Date) =>
  Math.max(1, Math.ceil((oldest.getTime() + DAY_MS - now.getTime()) / 1000));

// The answers as stored: each paired with the question it answers.
export const answersOf = (
  prompts: readonly string[],
  given: readonly string[],
) => prompts.map((prompt, i) => ({ prompt, answer: (given[i] ?? "").trim() }));
