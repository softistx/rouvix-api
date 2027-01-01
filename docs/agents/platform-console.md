# Platform console

Its other rules are in `AGENTS.md`, under the same heading.

- `src/modules/platform` over `@softistx/alxia-operators` (`src/config/operators.ts`). Operators are
  not janus relations: neither the platform `admins` nor the moderators are operators, and an
  operator has no right in any organisation.
- `resendPlatformOrganisationInvitation` invites the first administrator again while none is
  active (to the same or a corrected address): the pending invitations are withdrawn in the same
  transaction, which writes the organisation's document first, as `acceptMembership` does.
- `PlatformOrganisation` shows identification, state, plan, quotas, two counts and whether the
  first administrator is awaited (dates only), nothing of an
  organisation's people or content: `platform.schema.spec.ts` fixes the fields.
- Each change to an organisation and its log line are one transaction; the log holds identifiers
  only. A first administrator's invitation token is only mailed.
- An operator's photo is read by the operator's own id, never its Clavix subject (`operatorAccountOf`).
- `bun run db:sync` also prepares the package's collections (`preparePlatform`): the app's database
  role cannot change a collection's validator.
