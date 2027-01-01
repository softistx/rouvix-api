# The register and organisation files

The section "Listings and photos" named below is `docs/agents/listings.md`.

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
