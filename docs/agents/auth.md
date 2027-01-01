# Auth, roles and tenancy

Its other rules are in `AGENTS.md`, under the same heading.

- **Identity is Clavix's** (owner decision 2026-12-03, migration from embedded janus, #44): the API verifies Clavix
  access tokens (`@softistx/alxia-clavix`, `src/config/clavix.ts`; `sub` is the former janus user id); sign-in, sign-up, password,
  second factor and sessions live there. The app's own profile is the `accounts` collection, keyed by `sub` (made on the first request
  of an unknown `sub` from its Clavix profile (access tokens carry no `email`, `email_verified` or `name`: `clavixProfileOf`, the machine client with `clavix:users.read`, injected into `clavixViewerOf` as `profileOf`; an unknown user or one with no address gets 401, an unreachable Clavix throws and is logged, no row); a known `sub` is re-read at most once per 60 s, a failed refresh keeps the row (when each `sub` was read is kept per process, capped at 1000 entries, `src/config/clavix-refresh.ts`); production refuses to boot without `CLAVIX_MACHINE_CLIENT_ID` and `CLAVIX_MACHINE_SECRET_FILE` (`src/config/clavix-boot.ts`); `2026-12-03-accounts-from-janus` copies the janus users).
  Janus keeps only the relations: `platform:main#admins|moderators`, `organisation:<id>#admins|agents`. Roles are relations,
  never fields. `src/auth/access.ts` is the `Access` port (`janusAccess` in production,
  `denyAll` by default at `createBase`); the guards in `src/auth/guards.ts` are the only code
  that asks it, and each is called first in a resolver (through the module's `support.ts`).
  **The profile is Clavix's, read live, never copied** (owner rule 2026-12-06): the app stores no name, given or family name or
  picture URL (the old `name`, `givenName`, `familyName` and `pictureUrl` fields of existing rows are no longer read nor written, and
  stay until the owner says to remove them). `IdentityDirectory` (`src/modules/accounts/accounts.identity.ts`, built in `createApp` (`src/config/app-ports.ts`),
  passed explicitly) reads the user through the machine client (`machine.user({ id: sub })`) and caches it per `sub` for 5 minutes
  at most, in process; a failed read logs and answers empty fields, never an error. `Account.displayName`, `givenName`,
  `familyName`, `hasPicture` and `locale` (Clavix's when it holds one, else the row's) and the other side's name in a chat read it;
  the picture is the shared route `GET /media/accounts/:accountId/picture?v=<pictureVersion>` (`clavixPictureRoute` of `@softistx/alxia-clavix/picture`, `src/http/picture.ts`; `pictureVersion` in GraphQL is a hash of the picture URL; streamed from Clavix's origin, 2 MiB, never the Clavix URL). A person named to a viewer shows their photo: the account route serves the holder and a moderator or platform admin who is not suspended; `GET /media/conversations/:conversationId/picture` the other side of a conversation the viewer reads (`otherAccountOf`, the same `partyAcross` as the name; an organisation has none), and `GET /media/operators/:operatorId/picture` an operator to operators (`src/http/picture-routes.ts`). The last two take no account id and tell none; every refusal is the same 404. Organisation members, invitations and log lines name nobody, so they carry no photo. `user.profileUpdated`, `user.avatarChanged` and `user.avatarRemoved` only drop that sub's cache entry. There
  is no in-app edit of the name (`UpdateProfileInput` keeps `locale` and `phone`), and moderators find an account by phone, not name.
- **Sign-up and sign-in are Clavix's**: no password, e-mail-link or phone-code mutation remains (`requestSignInCode`,
  `confirmSignInCode`, `signUpWithEmail`, `signInWithPassword`, the verification and reset mutations are gone; the codes stay in the
  inventory and the migrations). `Viewer.emailVerified` is the Clavix profile's `emailVerified` (a token claim wins when present), kept on the row for background mail copies.
  A phone is a profile field (`updateProfile(phone)`, `contactPhone`: not unique, not verified, +237 rules); `Viewer.phone` is
  `contactPhone ?? provenPhone`, and a legacy `provenPhone` (carried over from janus) is the only phone that proves anything.
  The first admin is made with `bun run admin:create <email> [--phone] [--name] [--country]` (Clavix's machine client makes the user
  by e-mail, then the row and the platform role).
- Specs open a session with a token a local issuer signs (`test/clavix.ts`: `mintToken`, `signedIn` in `test/fixtures.ts`), never a
  sign-in flow; the webhooks are signed with `webhookSecret` (Standard Webhooks).
