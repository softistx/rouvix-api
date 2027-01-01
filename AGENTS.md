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
concern: `config` (env, db, redis, auth, ai, and `createApp`'s ports and lifecycle), `http` (context, schema, csrf, limits),
`auth` (`auth.ts` janus, `access.ts`, `guards.ts`), `tenancy` (`scoped()`, the directory),
`i18n` (the `ErrorCode` inventory), `mail`, `geocoder`, `describer`, `embedder`, `throttle`, `storage`, `ocr`
(with the readers of OCR text: the zone, the ID-like check), `redactor` and `vault` (the ports'
adapters), `shared`,
`migrations` (with its `kit/`), `scripts` and `modules`. A module is `modules/<name>/`:
flat for one entity, a folder per role (`graphql/`, `models/`, `services/`, `resolvers/`)
for several, with `<name>.errors.ts` (+ spec), `.rules.ts`, `.utils.ts`, `.janus.ts` and an
`index.ts` barrel. A spec sits beside its file; end to end is `test/e2e/`. A file stays
under 250 lines (a domain service may pass it, then each method stays under 50) and a
function under 80; in a spec, each `test(...)` callback does. No helper function at the top
of a service, a resolver or a data-loader: it goes to the module's `utils`, `rules` or `errors`.

## Read before you touch

| You touch                                                        | Read                              |
| ---------------------------------------------------------------- | --------------------------------- |
| sign-in, accounts, names, photos of people, invitations, guards  | `docs/agents/auth.md`             |
| the register, an organisation's files or logo, verification      | `docs/agents/register.md`         |
| operators, the platform console, a new write for an organisation | `docs/agents/platform-console.md` |
| a port or its adapter: mail, push, throttle, AI, OCR, storage    | `docs/agents/ports.md`            |
| countries, categories, safe places, geocoding                    | `docs/agents/configuration.md`    |
| listings, uploads, photos, ID documents                          | `docs/agents/listings.md`         |
| search and the map                                               | `docs/agents/search.md`           |
| notifications, preferences, push                                 | `docs/agents/notifications.md`    |
| reports, suspensions, trust scores, the audit log                | `docs/agents/moderation.md`       |
| receipts and posters                                             | `docs/agents/documents.md`        |
| retention jobs, expiry, deletion, embeddings                     | `docs/agents/retention.md`        |

## Checks

`bun run verify` is the green bar: `generate`, `schema:print --check` (commit `schema.graphql`
after any `.graphqls` change), `biome ci`, `lint:promises` (no floating promise: await it, or `void` it on purpose), `bun check --no-script`, `bun test`. A GraphQL document in a spec
is held in a SCREAMING_SNAKE_CASE constant. Assert `extensions.code`, never the message.

## Errors and migrations

- Each module's `<name>.errors.ts` declares `codes = defineCodes("<name>", [...])`; `auth` and
  `validation` are in `src/i18n/codes.ts`, which unions them into `ErrorCode`. The messages are
  data: a **new** migration with `upsertTranslations` and both languages' JSON (`fr` and `en`
  with the same keys and arguments), its `down` deleting exactly the keys it created. A shipped
  migration never changes. `src/i18n/coverage.spec.ts` requires a message per code and
  language, and a row in CONTEXT.md's Error codes table.
- `bun run db:sync` then `bun run db:migrate` are the deployment steps; the server refuses to
  start on a pending migration and, outside production, applies them itself.

## Auth, roles and tenancy

- A suspended account (`suspendedAt`, moderation) or a disabled one (`disabledAt`, Clavix's `user.disabled` webhook, lifted by
  `user.enabled`) passes no guard (`requireUser`: `accounts.errors.suspended`, 403); `viewer` still tells it. `user.deleted` tombstones the
  sub (`erasedSubs`: sub and date only, so a still-valid token gets 401 and makes no row), erases the `accounts` row and revokes the
  platform and organisation roles (`organisation:<id>#admins|agents`). The webhook then erases the sub's notices, preferences
  and push subscriptions (`ErasedNotifications`, the retired copies included), after the tombstone. The janus-to-accounts migration skips a user with no e-mail
  (a legacy phone-only account; production holds none). The webhooks are `POST /webhooks/clavix` (`src/config/clavix-webhooks.ts`, secret file mode 0600).
- An organisation's guard answers `organisations.errors.organisation-not-found` (404) both for
  an unknown slug and for one the viewer is no member of, then 403 for an agent calling an admin
  operation. Organisation-owned collections declare `tenantField` first and are read and
  written through `scoped()`; the `organisations` collection is the tenant itself.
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

## Platform console

- Every platform operation calls `requireOperator` first (404 for an account that is no operator);
  a change to the operators needs a sign-in under 10 minutes old (`requireFreshManager`).
- A suspended organisation is read-only. `requireOrgAgent` and `requireOrgAdmin` refuse its writes
  (a query passes: `ctx.reading`), and `requireWritable` covers the other ways in (listing editor,
  claim, match, chat and handover of the organisation's side, loss receipt). A new write for an
  organisation must pass one of them.

## Listings and photos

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

## Search and the map

- `searchListings` and `mapListings` are public: no guard, `throttleVisitor(ctx)` first (the
  `throttle.errors.*` namespace is shared, like `auth` and `validation`).
- They read the derived fields of `listings` (`searchText`, `cityKey`, `geo`), written with the
  content by `storedFields` and never returned: an ID document's `searchText` is its type only, a
  place label is never searched, and `geo` is the public point snapped to about 220 m. Never query
  `place.point`. `search.schema.spec.ts` and `search.leak.e2e.spec.ts` guard this.

## Moderation

- The audit log (`auditLog`) has `append` and reads only, no update or delete. It notes the
  moderation actions, the platform admin's config changes, the register changes, and each read of a
  claim selfie, an ID photo, an organisation document or a reported message. The split: those reads fail closed
  (`AuditLog.recordRead`, the read is refused with 503 when the line cannot be written); the
  moderation, config and register entries fail open (`record`, a failed write is logged and the
  action goes ahead). Moderators and the platform admin read it; moderators are named through janus roles
  (`addModerator`, `removeModerator`, `Access.setModerator`).
