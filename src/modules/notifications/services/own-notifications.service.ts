import type { PushSubscriptionJson } from "@softistx/notify";
import type { Notifier } from "../notifications.catalogue";
import { refusedAs } from "../notifications.errors";
import { recipientOf } from "../notifications.utils";

// The viewer's own centre over @softistx/notify: list, read, preferences and
// push devices. `accountId` is the viewer's, never an argument of a request.
export class OwnNotifications {
  constructor(
    private readonly notify: Notifier,
    private readonly issuer: string,
  ) {}

  list(
    accountId: string,
    page: { first: number; after?: string | undefined; unread?: boolean },
  ) {
    return this.notify.notices.list(this.recipient(accountId), page);
  }

  markRead(accountId: string, ids: readonly string[] | "all") {
    return this.notify.markRead(this.recipient(accountId), ids);
  }

  markSeen(accountId: string, upTo: Date) {
    return this.notify.markSeen(this.recipient(accountId), upTo);
  }

  preferences(accountId: string) {
    return this.notify.preferences.get(this.recipient(accountId));
  }

  updatePreferences(
    accountId: string,
    change: Parameters<Notifier["preferences"]["update"]>[1],
  ) {
    return this.refusing(() =>
      this.notify.preferences.update(this.recipient(accountId), change),
    );
  }

  subscribePush(accountId: string, subscription: PushSubscriptionJson) {
    return this.refusing(() =>
      this.notify.subscribePush(this.recipient(accountId), subscription),
    );
  }

  unsubscribePush(accountId: string, endpoint: string) {
    return this.notify.unsubscribePush(this.recipient(accountId), endpoint);
  }

  private recipient(accountId: string) {
    return recipientOf(this.issuer, accountId);
  }

  private async refusing<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      throw refusedAs(error);
    }
  }
}
