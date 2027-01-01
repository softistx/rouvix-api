# Notifications and settings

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
