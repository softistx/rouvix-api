# rouvix-api: rules for agents and contributors

The GraphQL API of rouvix, a lost & found app for documents and objects, Cameroon
first: Bun, alxia, GraphQL Yoga, `@softistx/mongo`, `@softistx/redis`, `@softistx/s3`,
`@softistx/janus` and the house AI SDK `@softistx/ai-*`. The specification is
[docs/spec.md](docs/spec.md), the roadmap [docs/roadmap.md](docs/roadmap.md).

The owner's rules for every repository are in `~/.claude/CLAUDE.md`; this file states
only what is rouvix-api's own. The stack's conventions are the `alxia-graphql-api`
plugin's (`build-an-alxia-graphql-api`, `add-a-module`, its `conventions-reviewer`).

- **Coordination**: the rouvix session in `~/workspace/dev/rouvix/` coordinates; send it
  status, merges, blockers and owner questions with a recommended option.
- **Branches**: `develop` is the default branch and there is no `main`. v1 is built on
  `feat/v1`: each slice is `feat/v1-<slice>` off it, PR'd with `--base feat/v1`.
- **Public repository**: no secret, no real phone number, no real ID document, no
  private app name in code, fixtures or docs. Fixtures use fake numbers (`+237 6 00 00 00 xx`)
  and drawn documents.
- **Tenancy**: the platform space plus one janus tenant per organisation; every
  organisation collection is read through `scoped()`, and a spec per module proves
  another organisation gets `not-found`.
- **ID documents never leave the VPS**: their photos go to the local OCR and blur only,
  never to Claude or any other remote service; a guard refuses the call and a spec
  proves it. The original photo is private and deleted when the listing closes. The guard
  is a heuristic: the local OCR cannot tell an ID photo with no readable text (blurred,
  angled, a card seen from its back) from an object's, so `suggestFromPhoto` also requires
  the author's own `categoryKey`, an active root that is no document's, before anything is
  sent; the photo's pixels are then the author's word against ours, and the prompt (empty
  fields, title `Document`) is the last backstop. That residual risk is accepted.
- **Masked by default**: no resolver returns a full ID number, a holder's full name, a
  phone number or an original ID photo to anyone but the person entitled to it (see
  spec §8); a leak spec per module guards it.
- **AI through `@softistx/ai-*` only**: no provider SDK, no app-side embeddings client.
  OCR and blur sit behind their ports. A gap is filed upstream and the slice waits.
- **CI**: Actions are disabled during the CI freeze; the local green bar is the proof
  until the monitoring session enables CI.

## Source layout

`src/` has the entry points at its root (`server.ts`, `app.ts`, its spec) and a folder per
concern: `config` (env, db, redis, sms, auth, ai, and `createApp`'s ports and lifecycle), `http` (context, schema, csrf, limits),
`auth` (`auth.ts` janus, `access.ts`, `guards.ts`), `tenancy` (`scoped()`, the directory),
`i18n` (the `ErrorCode` inventory), `sms`, `mail`, `geocoder`, `describer`, `embedder`, `throttle`, `storage`, `ocr`
(with the readers of OCR text: the zone, the ID-like check), `redactor` and `vault` (the ports'
adapters), `shared`,
`migrations` (with its `kit/`), `scripts` and `modules`. A module is `modules/<name>/`:
flat for one entity, a folder per role (`graphql/`, `models/`, `services/`, `resolvers/`)
for several, with `<name>.errors.ts` (+ spec), `.rules.ts`, `.utils.ts`, `.janus.ts` and an
`index.ts` barrel. A spec sits beside its file; end to end is `test/e2e/`. A file stays
under 250 lines (a domain service may pass it, then each method stays under 50) and a
function under 80; in a spec, each `test(...)` callback does. No helper function at the top
of a service, a resolver or a data-loader: it goes to the module's `utils`, `rules` or `errors`.

## Auth, roles and tenancy

- **Identity is Clavix's** (owner decision 2026-12-03, migration from embedded janus, #44): the API verifies Clavix
  access tokens (`@softistx/alxia-clavix`, `src/config/clavix.ts`; `sub` is the former janus user id); sign-in, sign-up, password,
  second factor and sessions live there. The app's own profile is the `accounts` collection, keyed by `sub` (made on the first request
  of an unknown `sub` from its Clavix profile (access tokens carry no `email`, `email_verified` or `name`: `clavixProfileOf`, the machine client with `clavix:users.read`, injected into `clavixViewerOf` as `profileOf`; an unknown user or one with no address gets 401, an unreachable Clavix throws and is logged, no row); a known `sub` is re-read at most once per 60 s, a failed refresh keeps the row (when each `sub` was read is kept per process, capped at 1000 entries, `src/config/clavix-refresh.ts`); production refuses to boot without `CLAVIX_MACHINE_CLIENT_ID` and `CLAVIX_MACHINE_SECRET_FILE` (`src/config/clavix-boot.ts`); `2026-12-03-accounts-from-janus` copies the janus users).
  Janus keeps only the relations: `platform:main#admins|moderators`, `organisation:<id>#admins|agents`. Roles are relations,
  never fields. `src/auth/access.ts` is the `Access` port (`janusAccess` in production,
  `denyAll` by default at `createBase`); the guards in `src/auth/guards.ts` are the only code
  that asks it, and each is called first in a resolver (through the module's `support.ts`).
- A suspended account (`suspendedAt`, moderation) or a disabled one (`disabledAt`, Clavix's `user.disabled` webhook, lifted by
  `user.enabled`) passes no guard (`requireUser`: `accounts.errors.suspended`, 403); `viewer` still tells it. `user.deleted` tombstones the
  sub (`erasedSubs`: sub and date only, so a still-valid token gets 401 and makes no row), erases the `accounts` row and revokes the
  platform and organisation roles (`organisation:<id>#admins|agents`). The webhook then erases the sub's notices, preferences
  and push subscriptions (`ErasedNotifications`, the retired copies included), after the tombstone. The janus-to-accounts migration skips a user with no e-mail
  (a legacy phone-only account; production holds none). The webhooks are `POST /webhooks/clavix` (`src/config/clavix-webhooks.ts`, secret file mode 0600).
  **The profile is Clavix's, read live, never copied** (owner rule 2026-12-06): the app stores no name, given or family name or
  picture URL (the old `name`, `givenName`, `familyName` and `pictureUrl` fields of existing rows are no longer read nor written, and
  stay until the owner says to remove them). `IdentityDirectory` (`src/modules/accounts/accounts.identity.ts`, built in `createApp` (`src/config/app-ports.ts`),
  passed explicitly) reads the user through the machine client (`machine.user({ id: sub })`) and caches it per `sub` for 5 minutes
  at most, in process; a failed read logs and answers empty fields, never an error. `Account.displayName`, `givenName`,
  `familyName`, `hasPicture` and `locale` (Clavix's when it holds one, else the row's) and the other side's name in a chat read it;
  the picture is the shared route `GET /media/accounts/:accountId/picture?v=<pictureVersion>` (`clavixPictureRoute` of `@softistx/alxia-clavix/picture`, `src/http/picture.ts`; `pictureVersion` in GraphQL is a hash of the picture URL; streamed from Clavix's origin, 2 MiB, never the Clavix URL). A person named to a viewer shows their photo: the account route serves the holder and a moderator or platform admin who is not suspended; `GET /media/conversations/:conversationId/picture` the other side of a conversation the viewer reads (`otherAccountOf`, the same `partyAcross` as the name; an organisation has none), and `GET /media/operators/:operatorId/picture` an operator to operators (`src/http/picture-routes.ts`). The last two take no account id and tell none; every refusal is the same 404. Organisation members, invitations and log lines name nobody, so they carry no photo. `user.profileUpdated`, `user.avatarChanged` and `user.avatarRemoved` only drop that sub's cache entry. There
  is no in-app edit of the name (`UpdateProfileInput` keeps `locale` and `phone`), and moderators find an account by phone, not name.
- An organisation's guard answers `organisations.errors.organisation-not-found` (404) both for
  an unknown slug and for one the viewer is no member of, then 403 for an agent calling an admin
  operation. Organisation-owned collections declare `tenantField` first and are read and
  written through `scoped()`; the `organisations` collection is the tenant itself.
- The register (`src/modules/register`, collection `registerEntries`, tenant-owned) is private to
  the organisation's agents: every resolver calls `requireOrgAgent` first, and another
  organisation's entry is `register.errors.entry-not-found`. Entries are numbered per
  organisation (the last number plus one, retried on the unique index). Every status change is
  one conditional write on the status it leaves and appends its event, so two parallel calls
  leave one winner. Publishing declares a FOUND listing (`listings.declare` with the
  organisation's `orgId`, kept at its address); handing over confirms the entry's own handover
  through `HandoversService.confirm`. The moderators' decision on a verification request is `OrganisationVerification`
  (grant, reject, revoke; the last two drop the safe-place flag). Every register change
  is noted in the audit log.
- An entry's files are its organisation's. Its `photoKeys` are read and published by any of its
  agents (`declare`'s `trustedKeys`, which the register service alone passes, never a request).
  Its `documentKeys` (`organisation-documents` uploads, on one entry at most and on no
  verification request) are read by its agents only, never by a moderator, and reach no listing
  and no public type. Such a read of a document, or a colleague's of a document category's
  photo, is audited. A media read names a key alone, so `RegisterAttachments` looks entries up
  by key across organisations: a deliberate exception to `scoped()`, whose caller checks the
  viewer against the organisation found. Its one write drops the keys of photos that no longer
  exist (see "Listings and photos").
- An organisation's mark is its `logoKey` (the private `organisation-logos` kind) or its
  `iconName`, never both, members only and not on `PublicOrganisation`. A logo is attached only
  by its uploader, within 12 hours of the upload, and worn by one organisation (a unique
  index). Replaced or removed, it is deleted once the write is in; the `logos` job takes, after
  24 hours, the ones no organisation wears (an archived one still wears its own). The gap
  between the two delays is what keeps the job from taking a logo being attached.
- A phone number never leaves the API whole but to its holder
  (`Account.phone`, reachable through `Viewer.account`; the moderators' account
  lookups read it masked and get no e-mail); everywhere else it is masked
  (`maskPhone`). `accounts.schema.spec.ts` guards it.
- **Moderators look accounts up by a whole phone number only**
  (`moderationAccounts`; a name is Clavix's and not stored here): the number is normalised to E.164
  (`normalizePhone`) and matched by equality, never by part of its digits, so
  the search cannot be used to guess a number digit by digit. `first` is capped
  at 50.
- **Invitations are by e-mail** (`inviteMember(slug, email, role)`, which needs a verified e-mail:
  `requireVerified`, as `createOrganisation`). The token is `<organisationId>.<32 random bytes>`, only its
  sha256 is stored, 7 days. `acceptMembership` needs `viewer.emailVerified` and the viewer's e-mail equal
  (case-insensitive) to the invited one (`mayTake`, `organisations.rules.ts`). Every security check reads
  proven identities only: `Viewer.provenPhone` (janus's `phone`) and the verified e-mail, never
  `Viewer.phone`, which is `contactPhone` (display, unproved). A legacy invitation held by a phone is
  accepted only against `provenPhone`; a `contactPhone` equal to it gets `invitation-invalid`. The creator's
  member row keeps its e-mail, never `contactPhone`. The token is returned to the
  administrator and, after the commit, mailed to the invited address in the background and in the
  inviter's request language (`InvitationMailService`): a failed mail never fails the invitation, and
  only the error's name is logged. `inviteMember` is throttled (`invitation-write`), since it mails an
  address the caller chose.
- **Sign-up and sign-in are Clavix's**: no password, e-mail-link or phone-code mutation remains (`requestSignInCode`,
  `confirmSignInCode`, `signUpWithEmail`, `signInWithPassword`, the verification and reset mutations are gone; the codes stay in the
  inventory and the migrations). `Viewer.emailVerified` is the Clavix profile's `emailVerified` (a token claim wins when present), kept on the row for background mail copies.
  A phone is a profile field (`updateProfile(phone)`, `contactPhone`: not unique, not verified, +237 rules); `Viewer.phone` is
  `contactPhone ?? provenPhone`, and a legacy `provenPhone` (carried over from janus) is the only phone that proves anything.
  The first admin is made with `bun run admin:create <email> [--phone] [--name] [--country]` (Clavix's machine client makes the user
  by e-mail, then the row and the platform role).
- Specs open a session with a token a local issuer signs (`test/clavix.ts`: `mintToken`, `signedIn` in `test/fixtures.ts`), never a
  sign-in flow; the webhooks are signed with `webhookSecret` (Standard Webhooks).

## Platform console

- `src/modules/platform` over `@softistx/alxia-operators` (`src/config/operators.ts`). Operators are
  not janus relations: neither the platform `admins` nor the moderators are operators, and an
  operator has no right in any organisation.
- Every platform operation calls `requireOperator` first (404 for an account that is no operator);
  a change to the operators needs a sign-in under 10 minutes old (`requireFreshManager`).
- `resendPlatformOrganisationInvitation` invites the first administrator again while none is
  active (to the same or a corrected address): the pending invitations are withdrawn in the same
  transaction, which writes the organisation's document first, as `acceptMembership` does.
- `PlatformOrganisation` shows identification, state, plan, quotas, two counts and whether the
  first administrator is awaited (dates only), nothing of an
  organisation's people or content: `platform.schema.spec.ts` fixes the fields.
- Each change to an organisation and its log line are one transaction; the log holds identifiers
  only. A first administrator's invitation token is only mailed.
- A suspended organisation is read-only. `requireOrgAgent` and `requireOrgAdmin` refuse its writes
  (a query passes: `ctx.reading`), and `requireWritable` covers the other ways in (listing editor,
  claim, match, chat and handover of the organisation's side, loss receipt). A new write for an
  organisation must pass one of them.
- An operator's photo is read by the operator's own id, never its Clavix subject (`operatorAccountOf`).
- `bun run db:sync` also prepares the package's collections (`preparePlatform`): the app's database
  role cannot change a collection's validator.

## Ports

`SmsSender` (`src/sms`: the log adapter, Africa's Talking), `Mailer` (the bumail Mail API through `@softistx/mail-bumail` when `BUMAIL_KEY_FILE` names the secret file holding the `bumail_` service key (shape-checked, never read or logged; deploy mounts `deploy/secrets/bumail-key`, owned by 1000:1000 (the image runs as `bun`), 0600, git-ignored; `BUMAIL_URL` overrides the endpoint), else SMTP through bumail with `MAIL_URL`, else the console mailer outside production; `MAIL_FROM` and `MAIL_FROM_NAME`, default `Rouvix <rouvix@softistx.com>`; production refuses to boot with no transport), the push sender (`src/config/push.ts`: `@softistx/push` behind `PUSH_VAPID_FILE`, none without it; `createFakePushSender` from `@softistx/notify/testing` in specs), `Geocoder`, `TrustScores` and `Directory` (`src/modules/conversations/conversations.janus.ts`: a low-trust flag and display names and badges, read from janus; a stub in each spec), `Throttle` (`src/throttle`: Redis rate limits, fail open for visitor reads, closed for the sign-in scopes and for `alert-write`, `suggestion-write`, `claim-write`, `message-write`, `report-write`, `handover-write`, `organisation-write`, `verification-write`, `invitation-write` and `receipt-check`; `memoryThrottle` in `test/throttle.ts`), the search's `ListingRanker` (`textRanker`, or `embeddingRanker` of `src/modules/ai` when `OLLAMA_URL` is set), `ObjectDescriber` (`src/describer`: Claude through `@softistx/ai-anthropic`, `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `CLAUDE_DAILY_CAP`; reached through `RemotePhotoGuard` only), `Embedder` (`src/embedder`: Ollama `nomic-embed-text` through `@softistx/ai-ollama`, `OLLAMA_URL` refused unless private; `fakeClaude` and `fakeOllama` in `test/ai.ts`), the photos' `MediaBucket` (`src/storage`), and the ID document pipeline's `Ocr` (`src/ocr`: the Tesseract sidecar of `docker/ocr`, its `OCR_URL` refused unless private; `fakeOcr` in `test/ocr.ts`), `ImageRedactor` (`src/redactor`: the whole photo blurred in process) and `IdVault` (`src/vault`: `ID_FIELDS_KEY`) are passed explicitly
and never defaulted but by `createApp`, from the environment (`SMS_PROVIDER`; the log adapter is
refused in production unless `SMS_LOG_IN_PRODUCTION=accept-no-delivery`, temporary until #59). A spec passes `memorySmsSender` (`test/sms.ts`), the memory mailer and the fake push sender.

## Errors and migrations

- Each module's `<name>.errors.ts` declares `codes = defineCodes("<name>", [...])`; `auth` and
  `validation` are in `src/i18n/codes.ts`, which unions them into `ErrorCode`. The messages are
  data: a **new** migration with `upsertTranslations` and both languages' JSON (`fr` and `en`
  with the same keys and arguments), its `down` deleting exactly the keys it created. A shipped
  migration never changes. `src/i18n/coverage.spec.ts` requires a message per code and
  language, and a row in CONTEXT.md's Error codes table.
- `bun run db:sync` then `bun run db:migrate` are the deployment steps; the server refuses to
  start on a pending migration and, outside production, applies them itself.

## Checks

`bun run verify` is the green bar: `generate`, `schema:print --check` (commit `schema.graphql`
after any `.graphqls` change), `biome ci`, `bun check`, `bun test`. A GraphQL document in a spec
is held in a SCREAMING_SNAKE_CASE constant. Assert `extensions.code`, never the message.

## Configuration data and geocoding

- `countries`, `categories` and `safePlaces` (`src/modules/config`) are global platform data: no
  `organisationId`, seeded by migrations (`kit/seed-documents.ts` inserts what is missing by `_id` and
  never overwrites what the platform admin edited; its `down` deletes the ids it seeded), read by
  every request and written by the platform admin (`requirePlatformAdmin`) through `setCountry`,
  `setCategory` and the safe-place mutations. Reads are public; `includeInactive` and every write
  are the admin's. A spec that writes them calls `resetConfig()` (`test/db.ts`).
- The categories are a tree of two levels: `DOCUMENT` (`isDocument`) with the document types under
  it (`CNI`, `PASSPORT`…), then the other roots. A country's `documentTypes` are keys of live
  document categories.
- Geocoding goes through the `Geocoder` port (`src/geocoder`): the Nominatim adapter keeps one
  request a second (a queue, in this process), sends the application's own User-Agent
  (`GEOCODER_USER_AGENT`, a contact in `deploy/.env`, never in this repository) and caches every
  answer (Redis, memory without it). `geocode` and `reverseGeocode` need a signed-in account. A spec
  uses `test/geocoder.ts` and never reaches a provider; a provider that fails is the 503
  `config.errors.geocoding-unavailable`.
- The seeded police stations are one central station per city at the city's centre: names and
  points are approximate and the platform admin completes them. No real person's data is seeded.

## Listings and photos

- `listings` and `listingUploads` (`src/modules/listings`) are platform data owned by their
  author (`authorId`); `orgId` puts a listing in an organisation's register (its agents edit it)
  and is not a tenant field. Who edits is `requireListingEditor` (`src/auth/guards.ts`): the author
  or an agent of `orgId`; anybody else, and an unknown or removed listing, is the one 404
  `listings.errors.listing-not-found`.
- **Masked by default**: `Query.listing` returns `PublicListing` only, for an open or claimed
  listing. No author, no question or answer, no phone, no original photo. A place is blurred to
  three decimals (about 110 m) unless the item is kept at a police station or an organisation. For
  an ID document (`documentType` set) the free text and the attributes are withheld; it shows its
  type, its country, the number masked but its first two characters (`maskedNumber`), the holder's
  first name and last-name initial (`holderHint`) and its photos blurred whole (`blurredPhotoKeys`,
  `/media/listing-blurred`). An object's photo the local OCR finds ID-like is shown blurred too. No
  resolver returns `idFields` (sealed) or `idNumberHash`, to anyone; closing or removing the
  listing deletes its ID photos, blurred copies and fields. `test/e2e/listings.id-leak.e2e.spec.ts`
  and `listings.id-remote.e2e.spec.ts` hold it, and `RemotePhotoGuard` (`src/modules/ai`) is the
  gate any call that would send a photo off the VPS goes through. `listings.schema.spec.ts` fixes what a visitor can reach and
  `test/e2e/listings.leak.e2e.spec.ts` reads it as text.
- Photos go through `@softistx/alxia-media` (`/media/listing-photos`, `src/http/media.ts`): the
  only transport beside `/graphql`, over a private bucket (`S3_*`), a key never a URL, no presigned
  URL. The upload is sniffed (jpeg, png, webp, 8 MB), decoded and re-encoded as one WebP of 1600 px at
  most, which drops EXIF, GPS and XMP; the original is never stored. A listing carries only keys its
  author uploaded (`listingUploads`), each once. `Photo.status` is settled after the write by the
  background job (`PhotosService.settle`); a photo missing from the bucket is dropped. A moderator
  with a report they may open on a listing (`ReportEvidenceService`) reads its photos whatever its
  status, each read of a non-public one written to the audit log first (`listing-photo.read`, fails
  closed); an ID or ID-like photo stays its blurred copy.
- Photo suggestions (`suggestFromPhoto`) are limited per account (`suggestion-write` on the Throttle
  port, 20 a day, 5 at once, fails closed) and by the platform-wide `CLAUDE_DAILY_CAP`. A call refused
  for its category or an unknown photo takes nothing; the limit is taken before the OCR guard and the
  daily cap.
- Specs use `test/bucket.ts` (an in-memory bucket) and drawn pictures (`test/images.ts`), never a
  real photo or ID image.
- Writes of a listing replace its content whole (a field given is the new value) under `version`,
  as the config module's do, rather than patching: the author's form always holds the whole. A
  declaration reports the content's issues together; an unknown country is the one early refusal.
- An account may upload thirty photos an hour (counted per account, not yet on the Throttle port); an upload never
  attached to a listing is not swept yet (a later slice). A photo that fails to settle is retried
  three times by the job and left pending (any later update of the listing settles it again); the
  removal of an ID document's photos at close is tried three times per photo and a failure is
  logged, the orphan sweep taking what remains.
- A register entry and the listing published from it share photo keys, and entries are never
  deleted. When a listing lets a photo go (update, close, expiry, removal), its own reference
  goes; `PhotosService.discard`, through its `EntryPhotos` port, then decides for the object:
  - an object's photo keeps its stored rendition while an entry carries the key (the blurred
    copy, the listing's own, is always deleted), and the organisation's agents still read it;
  - an ID's (a document listing's, a photo the OCR found ID-like, or one never checked) never
    outlives the listing: it is deleted, and only once it is gone do the entries drop the key
    (a `$pull` that raises their version, so a stale edit is refused).
  - an entry edit that drops a key deletes the object when no listing and no other entry holds
    it.
- A found item may be kept at an organisation only in that organisation's register; `AT_POLICE` is
  the author's word until a safe place is linked to the listing.

## Search and the map

- `searchListings` and `mapListings` are public: no guard, `throttleVisitor(ctx)` first (the
  `throttle.errors.*` namespace is shared, like `auth` and `validation`).
- They read the derived fields of `listings` (`searchText`, `cityKey`, `geo`), written with the
  content by `storedFields` and never returned: an ID document's `searchText` is its type only, a
  place label is never searched, and `geo` is the public point snapped to about 220 m. Never query
  `place.point`. `search.schema.spec.ts` and `search.leak.e2e.spec.ts` guard this.
- `search.ranking.ts` holds the `ListingRanker` port (the ranking role).

## Notifications and settings

- `notifications` (`src/modules/notifications`) is rouvix's side of `@softistx/notify`: the catalogue of
  seven types, the wording and links (`render`), the recipient and the GraphQL operations. The package
  stores `notifyNotices`, `notifyPreferences` (channels per type, `showPreviews`) and
  `notifyPushSubscriptions` (`@softistx/notify-mongo`; endpoint and keys are secrets of the device, never
  returned). Every operation is the signed-in account's own; the language is the account row's.
- The recipient is `{ iss, sub }`: the Clavix issuer (`clavixIssuer()`, the one helper) and the account id.
- Modules tell an account something through `ctx.services.notifier.notify(accountId, { kind, listingId? })`,
  and nothing else. In-app is locked on; push is on and e-mail off by default; previews are off. A
  suspended account gets the in-app notice only; e-mail goes to a verified address only, and only when
  `uiUrl` is https. An item's title appears only with previews on, through `previewOf` (never an ID
  document's, never an object with a blurred copy or one the account may not see, never a title with six
  digits in a row). `render.spec.ts` and `notify.service.spec.ts` hold it.
- With Redis the deliveries go through queues whose workers run inside the API (`src/config/notify.ts`,
  started and stopped by `src/app.ts`); without it, in the background.
- Web Push needs `PUSH_VAPID_FILE` (`docs/operations.md`); the API never prints or logs a key. A push
  endpoint must be an https URL of a known push service (`PUSH_HOSTS`).
- The old `notifications` and `accountSettings` collections were copied by the `notify-data` migration
  and stay, untouched.

## Moderation

- One store, `reports` (`src/modules/moderation`): listings, accounts and organisations are reported
  through `report`, messages through the chat (`conversations` hands its reports to the
  `MessageReportSink` port, which writes `reports`; the old `messageReports` rows are copied by the
  `reports-from-message-reports` migration and stay). One open report per (reporter, target); an
  automatic report (a money request) has no reporter. The reporter and the reported ids are
  moderator-only fields (`moderation.schema.spec.ts`).
- Every decision (dismiss, remove a listing, suspend, restore, verification grant/reject/revoke) is one
  conditional write filtered on the status it leaves; the losing call gets `report-not-open` or the
  module's 409. Notices, trust events, safe-place drops and audit lines follow the main write through
  `quietly` and are logged, never thrown.
- `report(id)` is a moderator's read of one report, refused like a decision on a report that concerns
  them (`requireFor`). `Report.subject` is resolved there only (`openedBy`, set after the guard), null
  in the queue and in a decision's answer: its reads have no batch port, and a reported message's text
  is one audit line each (`message.read`, fails closed). The subject types are narrow on purpose: no
  e-mail, a masked phone, no ID original, the reported message alone.
- The queue is filtered by status and target (`reports_queue`, `reports_queue_target`), the audit log
  by actor, action, target type, target id and period (one index per filter, newest first).
- A suspension is `suspendedAt` on the `accounts` row; a
  moderator or the platform admin is never suspended by a moderator (`Access.isStaff`).
- The trust score (0 to 100) is rouvix's own: counters in `trustScores`, then `trustScoreOf`. The
  `TrustEvents` port is passed to claims, handovers and reviews explicitly, never defaulted.
- The audit log (`auditLog`) has `append` and reads only, no update or delete. It notes the
  moderation actions, the platform admin's config changes, the register changes, and each read of a
  claim selfie, an ID photo, an organisation document or a reported message. The split: those reads fail closed
  (`AuditLog.recordRead`, the read is refused with 503 when the line cannot be written); the
  moderation, config and register entries fail open (`record`, a failed write is logged and the
  action goes ahead). Moderators and the platform admin read it; moderators are named through janus roles
  (`addModerator`, `removeModerator`, `Access.setModerator`).

## Documents

- `receipts` and `receiptCounters` (`src/modules/documents`) are global platform data: a receipt belongs
  to a listing and its author, never to an organisation.
- `lossReceipt` shows the verification token once; only its sha256 is stored, and `verifyReceipt`
  compares it with `sameHash`. A second call returns the same receipt with a null token.
- `verifyReceipt` is public, counted on the client address first (`receipt-check`, fail closed), and
  gives one answer for an unknown reference, a wrong token and a malformed input.
- `posterData` is public for open or claimed listings and reads the masked public view: an ID
  document's photo is its blurred copy.
- Reference numbers (`RVX-<country>-<year>-<n>`) may have gaps: a lost race burns a number.

## Retention jobs

- `src/modules/retention` runs the jobs of spec section 7 on one `@softistx/redis` queue
  (`retention`, its `schedules`): no third-party scheduler. `RetentionService.run(job)` maps a job to a
  sweep, logs `rouvix-api: retention <job>: <count>` and rethrows a failure so the queue tries again
  (`attempts: 2`). `createApp` starts the worker in `onStart` and closes it in `onStop`, only where
  `REDIS_URL` is set (specs and a laptop without redis run no job). Schedules fire only while a worker
  runs, and the queue runs one occurrence at a time across processes.
- The sweeps belong to the module that owns the data (`ListingRetention`, `ClaimsRetention`,
  `HandoversRetention`, `RegisterRetention`, `ConversationsRetention`, `TrustService.refreshStale`,
  `EmbeddingSweep`);
  the jobs write only through them, as `SYSTEM_ACTOR`. Wiring is `service-parts/retention.ts`, not
  `services()`. The clock is passed in, never defaulted.
- Every job is idempotent and every state change is a conditional write on the state it leaves, so
  two runs overlapping, or an author extending while the expiry runs, change a row once. A deletion
  comes before the write that drops its key: a listing whose objects could not all be deleted
  (`PhotosService.discard` answers the failure count; a photo kept for a register entry is not a
  failure) keeps its keys for the next run.
- Jobs: `expiry-reminder` (7 days before; `extend` clears `expiryReminderAt`), `expiry` (hourly; 90
  days, ID photos, blurred copies and fields go), `id-unclaimed` (a found ID document open after 30 days
  flags `unclaimedId` with the 5 nearest safe places within 10 km and tells its author), `id-data`
  (an ended listing still holding ID data), `selfies` (finished claims, ended listings, orphaned
  uploads over a day), `destruction` (register entries past the organisation's `destructionDelayDays`
  get `destructionProposedAt`; an agent destroys, never a job), `chats` (messages and chat photos 90
  days after the close unless a report is open), `accepts` (an ACCEPTED claim whose listing is still
  OPEN after a minute goes back to PENDING), `settle` (CONFIRMED handovers whose listing is still
  CLAIMED are settled again, the claimant not told twice), `trust` (scores older than a day),
  `embeddings` (hourly at :35; open listings, never an ID document's, with no vector, another model's or
  one from a former text, are embedded and then matched as a publish does).
- `embeddings` stores at most 200 a run (`EMBEDDING_BATCH`), stops at the embedder's first failure and
  does nothing without an embedder. A former text is found by comparing `textHash` while paging the open
  listings by `_id`, so an edit keeps its old vector until the job replaces it, and listings with nothing
  to embed take no place in the run's cap.
- `expire` writes the state first (conditional on `status` and the `expiresAt` it read, so an extension
  wins and nothing is deleted), then deletes the objects, then drops the keys and ID fields with a second
  conditional write on `EXPIRED`; a failed delete leaves an `EXPIRED` listing for `id-data` to finish.
- `accepts` reverts, then re-reads the listing and puts the acceptance back if it is now `CLAIMED`.
  Residual window: an accept whose listing write lands after that re-read leaves a PENDING claim on a
  CLAIMED listing, which `ClaimsService.settle` expires; no data is lost.
- `ConversationsRetention.purge` pages the ended listings (`ListingsService.endedBefore`) and takes their chats, so chats
  kept by a report never starve another; a failing bucket leaves that chat unmarked and the run goes on.
- `OrganisationsService.destructionDelays` is the one cross-organisation read of the jobs: it lists
  every organisation's id and `destructionDelayDays` (nothing else); entries are then touched through
  `scoped()` one organisation at a time.
- Left over: the `orgsOf` and `unverifiedPartners` caching of the same spec item is not done. A
  `close` or `remove` of a listing still drops the references even if a bucket delete failed; only
  the sweeps retry, so such an orphan is caught only while it is referenced.
