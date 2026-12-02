// A confirmed handover is settled again only after this grace: the confirm
// itself is still settling right after it.
export const SETTLE_GRACE_MS = 2 * 60 * 1000;
export const SETTLE_BATCH = 100;
// Older confirmed handovers are not looked at: their listing settled long ago.
export const SETTLE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
