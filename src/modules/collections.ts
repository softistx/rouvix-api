// Every collection of the app, under the key the Mongo exposes it by
// (`mongo.db.organisations`): src/config/db.ts wires this module object. A
// module adds its models here. Biome sorts the exports by path, so no block is
// grouped by position. The global collections (no `organisationId`; AGENTS.md,
// Tenancy) are translations' `translations`, which migrations write, the startup
// load reads and a request never does, and config's `countries`, `categories`
// and `safePlaces`: platform data, seeded by migrations, read by every request
// and edited by the platform admin, and ai's `aiUsage`, the day's count of Claude
// calls, moved by atomic increments of the usage service alone, and config's
// `translationUsage`, the month's tokens of the label translation. The matching
// module's `matches` and `matchingSettings` and the alerts' `savedAlerts` and
// `alertHits` are platform data too: a match is the pair of two listings (read
// through the listing's side), the settings one document, an alert its
// account's own (`ownerId`). The claims' `claims` are a claimant's own
// (`claimantId`), read for a listing by its editors. The conversations'
// `conversations`, `messages` and `messageReports` (kept for the data
// migration; moderation's `reports` is the one queue now) belong to the two sides of
// a claim (`finderId`, `claimantId`; a report's `reporterId` and `reportedId`),
// the handovers' `handovers`, `handoverAttempts` and `reviews` to the same two
// accounts (the attempts are the code's lock, keyed by `handoverId`). The listings' `listings` and `listingUploads`
// are platform data too: an account's own, owned by its author (`authorId`), with
// an optional `orgId` for an organisation's register (not a tenant field). The notifications' `notifications`,
// `accountSettings` and `pushSubscriptions` are an account's own (`accountId`).
// Moderation's `reports`, `suspensions`, `trustScores` and `auditLog` are platform
// data, read and written by the moderation module alone. `organisations` is the tenant itself; every
// other collection is organisation-owned (janus keeps its relations,
// src/config/janus-sync.ts). `accounts` is the profile of a person, keyed by
// their Clavix `sub`: a person's own, never an organisation's.

// The notices, the preferences and the push subscriptions come from
// @softistx/notify-mongo, keyed by (iss, sub). The collections of the module
// they replace are read by the migration that copied them, and stay.
export {
  notifyNotices,
  notifyPreferences,
  notifyPushSubscriptions,
} from "@softistx/notify-mongo";
export { accounts, erasedSubs } from "./accounts/models";
export { aiUsage } from "./ai/models";
export { alertHits, savedAlerts } from "./alerts/models";
export { claimAttempts, claims } from "./claims/models";
export {
  categories,
  countries,
  safePlaces,
  translationUsage,
} from "./config/models";
export {
  conversations,
  messageReports,
  messages,
} from "./conversations/models";
export { receiptCounters, receipts } from "./documents/models";
export {
  handoverAttempts,
  handovers,
  reviews,
} from "./handovers/models";
export { listings, listingUploads } from "./listings/models";
export { matches, matchingSettings } from "./matching/models";
export {
  auditLog,
  reports,
  suspensions,
  trustScores,
} from "./moderation/models";
export { members, organisations } from "./organisations/models";
export { registerEntries } from "./register/models";
export { translations } from "./translations/translations.model";
