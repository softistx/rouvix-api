import { defineNotices, type Notify } from "@softistx/notify";

// What a notice is about (spec §5.6). The in-app notice is the account's own
// record of what happened, so it is always on; push is on and mail off until
// the account says otherwise, for every kind.
export const NOTIFICATION_KINDS = [
  "MATCH",
  "MESSAGE",
  "CLAIM",
  "ALERT",
  "MODERATION",
  "EXPIRY",
  "ID_UNCLAIMED",
] as const;

export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

const always = { locked: ["inApp"] } as const;

export const catalogue = defineNotices<NotificationKind>({
  types: {
    MATCH: always,
    MESSAGE: always,
    CLAIM: always,
    ALERT: always,
    MODERATION: always,
    EXPIRY: always,
    ID_UNCLAIMED: always,
  },
});

// The notify service of this app, over its catalogue.
export type Notifier = Notify<NotificationKind>;
