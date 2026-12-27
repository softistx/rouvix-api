// A logo upload may be attached for this long (the upload is followed by the
// save within minutes)...
export const LOGO_ATTACH_MS = 12 * 60 * 60 * 1000;
// ...and one no organisation carries is swept after this long. The gap between
// the two is what keeps the sweep from ever taking a logo being attached.
export const ORPHAN_LOGO_MS = 24 * 60 * 60 * 1000;
export const LOGO_SWEEP_BATCH = 200;
