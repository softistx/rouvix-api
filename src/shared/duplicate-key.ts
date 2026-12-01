const DUPLICATE_KEY = 11000;

// Whether a MongoDB write failed on a unique index (an `E11000`): the
// idempotent writers (a pair of listings, an alert's hit) read it as "already
// recorded". Anything else is a real failure and is thrown by the caller.
export const isDuplicate = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  error.code === DUPLICATE_KEY;
