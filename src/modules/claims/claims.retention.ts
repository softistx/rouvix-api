// What the claims' sweeps wait before they act, and how many they take.
export const ACCEPT_GRACE_MS = 60 * 1000;
// A selfie uploaded and never attached to a claim is kept this long (an upload
// is followed by the claim within minutes).
export const ORPHAN_SELFIE_MS = 24 * 60 * 60 * 1000;
export const SWEEP_BATCH = 200;
// The statuses in which a claim holds no selfie any more.
export const SELFIE_FREE_STATUSES = [
  "PROOF_FAILED",
  "REJECTED",
  "WITHDRAWN",
  "EXPIRED",
] as const;
