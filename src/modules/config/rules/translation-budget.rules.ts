import type { TranslationRequest } from "../config.translator";

// A label may be asked again (a failed check) or split (an unusable answer):
// the calls of one translation are capped, so that the estimate stays a bound.
export const CALLS_PER_TRANSLATION = 4;

// A token is at least a byte. Each call sends the rules and the tool (2000) and
// the text at most three times, and answers at most 1024 tokens plus the text.
export function estimateOf({ text }: TranslationRequest): number {
  const bytes = Buffer.byteLength(JSON.stringify(text));
  return CALLS_PER_TRANSLATION * (2000 + 3 * bytes + 1064 + text.length);
}

export const monthOf = (now: Date) => now.toISOString().slice(0, 7);

// A month is closed once its tokens reach the cap, or once a translation did
// not fit under it. A higher cap opens it again.
export const capReached = (
  spent: { tokens: number; stoppedAt: number | null } | undefined,
  cap: number,
) =>
  cap <= 0 ||
  (spent !== undefined &&
    (spent.tokens >= cap || (spent.stoppedAt ?? 0) >= cap));
