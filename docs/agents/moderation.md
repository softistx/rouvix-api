# Moderation

Its other rules are in `AGENTS.md`, under the same heading.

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
