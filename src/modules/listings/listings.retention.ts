// The retention rules of a listing (spec §7): the author is reminded seven
// days before it expires, a found ID document nobody claimed in 30 days flags
// its finder with the nearest safe places.
export const REMINDER_DAYS = 7;
export const ID_UNCLAIMED_DAYS = 30;
export const RETENTION_BATCH = 200;
// The places suggested around an unclaimed ID: radius and count.
export const UNCLAIMED_RADIUS_M = 10_000;
export const UNCLAIMED_PLACES = 5;
// The statuses in which a listing holds no ID data and no ID photo any more.
export const ENDED_STATUSES = ["CLOSED", "EXPIRED", "REMOVED"] as const;
