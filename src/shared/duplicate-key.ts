const DUPLICATE_KEY = 11000;

const codeOf = (error: object, key: "code" | "serverCode") =>
  key in error ? (error as Record<string, unknown>)[key] : undefined;

// Whether a MongoDB write failed on a unique index (an `E11000`): the
// idempotent writers (a pair of listings, an alert's hit, a claim) read it as
// "already recorded". The driver's own error carries `code`; the typed
// collection API (`create`, `update`) wraps it in a `ConflictError` whose
// `serverCode` is the same number. Anything else is a real failure and is
// thrown by the caller.
export const isDuplicate = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  (codeOf(error, "code") === DUPLICATE_KEY ||
    codeOf(error, "serverCode") === DUPLICATE_KEY);
