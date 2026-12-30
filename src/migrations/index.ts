import type { Migration } from "@softistx/mongo/migrations";
import { accountsErrors } from "./2026-11-25-accounts-errors.migration";
import { initialCatalogues } from "./2026-11-25-initial-catalogues.migration";
import { organisationsErrors } from "./2026-11-25-organisations-errors.migration";
import { slugReserved } from "./2026-11-25-slug-reserved.migration";
import { categoriesSeed } from "./2026-11-26-categories.migration";
import { configErrors } from "./2026-11-26-config-errors.migration";
import { countriesSeed } from "./2026-11-26-countries.migration";
import { safePlacesSeed } from "./2026-11-26-safe-places.migration";
import { listingsErrors } from "./2026-11-27-listings-errors.migration";
import { listingsSearch } from "./2026-11-28-listings-search.migration";
import { throttleErrors } from "./2026-11-28-throttle-errors.migration";
import { aiErrors } from "./2026-11-29-ai-errors.migration";
import { listingsIdFields } from "./2026-11-29-listings-id-fields.migration";
import { aiObjectsErrors } from "./2026-11-30-ai-objects-errors.migration";
import { notificationsErrors } from "./2026-12-01-notifications-errors.migration";
import { signInErrors } from "./2026-12-01-sign-in-errors.migration";
import { listingsIdHashes } from "./2026-12-02-listings-id-hashes.migration";
import { matchingErrors } from "./2026-12-02-matching-errors.migration";
import { accountsFromJanus } from "./2026-12-03-accounts-from-janus.migration";
import { claimsErrors } from "./2026-12-03-claims-errors.migration";
import { uploadsKind } from "./2026-12-03-uploads-kind.migration";
import { chatHandoverErrors } from "./2026-12-04-chat-handover-errors.migration";
import { organisationsRegisterErrors } from "./2026-12-05-organisations-register-errors.migration";
import { moderationErrors } from "./2026-12-06-moderation-errors.migration";
import { reportsFromMessageReports } from "./2026-12-06-reports-from-message-reports.migration";
import { documentsErrors } from "./2026-12-07-documents-errors.migration";
import { emailSignupErrors } from "./2026-12-08-email-signup-errors.migration";
import { listingsSearchWords } from "./2026-12-18-listings-search-words.migration";
import { handoverCodeErrors } from "./2026-12-22-handover-code-errors.migration";
import { accountsOldNames } from "./2026-12-23-accounts-old-names.migration";
import { francophoneCountries } from "./2026-12-23-francophone-countries.migration";
import { labelTexts } from "./2026-12-23-label-texts.migration";
import { notifyData } from "./2026-12-23-notify-data.migration";
import { notifyErrors } from "./2026-12-23-notify-errors.migration";
import { notifyErrorsSpacing } from "./2026-12-25-notify-errors-spacing.migration";
import { organisationMarkErrors } from "./2026-12-27-organisation-mark-errors.migration";
import { platformErrors } from "./2026-12-28-platform-errors.migration";
import { platformFirstAdmin } from "./2026-12-29-platform-first-admin.migration";
import { listingsSearchLetters } from "./2026-12-30-listings-search-letters.migration";

// The migrations `bun run db:migrate` applies, in EXECUTION order: the only
// thing `migrate`, `rollback` and the boot check read. A new migration is
// appended at the end; none is removed or reordered. An id is
// `YYYY-MM-DD-<slug>` and permanent: a name, not a sort key. One merged into
// `develop` never changes: a fix is a new migration. A migration imports
// nothing from `src/modules/` (models evolve); it imports its JSON,
// `mongodb` types and `kit/`.
export const migrations: readonly Migration[] = [
  initialCatalogues,
  accountsErrors,
  organisationsErrors,
  slugReserved,
  categoriesSeed,
  countriesSeed,
  safePlacesSeed,
  configErrors,
  listingsErrors,
  throttleErrors,
  listingsSearch,
  aiErrors,
  listingsIdFields,
  aiObjectsErrors,
  notificationsErrors,
  signInErrors,
  listingsIdHashes,
  matchingErrors,
  claimsErrors,
  uploadsKind,
  chatHandoverErrors,
  organisationsRegisterErrors,
  moderationErrors,
  reportsFromMessageReports,
  documentsErrors,
  emailSignupErrors,
  accountsFromJanus,
  listingsSearchWords,
  handoverCodeErrors,
  labelTexts,
  accountsOldNames,
  notifyErrors,
  notifyData,
  francophoneCountries,
  notifyErrorsSpacing,
  organisationMarkErrors,
  platformErrors,
  platformFirstAdmin,
  listingsSearchLetters,
];
