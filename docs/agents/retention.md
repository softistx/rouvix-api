# Retention jobs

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
