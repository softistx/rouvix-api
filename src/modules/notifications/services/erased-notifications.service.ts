import type { AppMongo } from "@/config/db";
import { recipientOf } from "../notifications.utils";

// The collections of the module @softistx/notify replaced, keyed by account:
// the data migration copied them and left them in place.
const RETIRED = [
  ["notifications", "accountId"],
  ["accountSettings", "_id"],
  ["pushSubscriptions", "accountId"],
] as const;

// What the notifications keep about a person, deleted with their account. The
// package has no erasure of its own, so the rows are deleted directly. A
// delivery queued before finds no notice and is skipped.
export class ErasedNotifications {
  constructor(
    private readonly db: AppMongo["db"],
    // Clavix's issuer: with the account's id, the recipient.
    private readonly issuer: string,
  ) {}

  // Safe to run again. A failure is thrown: the caller's webhook is retried.
  async erase(sub: string) {
    const recipient = recipientOf(this.issuer, sub);
    await Promise.all([
      this.db.notifyNotices.deleteMany(recipient),
      this.db.notifyPreferences.deleteMany(recipient),
      this.db.notifyPushSubscriptions.deleteMany(recipient),
      ...RETIRED.map(([name, field]) =>
        this.db.collection<Record<string, string>>(name).deleteMany({
          [field]: sub,
        }),
      ),
    ]);
  }
}
