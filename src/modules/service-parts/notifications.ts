import {
  type NotifyDeps,
  NotifyService,
  OwnNotifications,
} from "../notifications";

import type { ServiceDeps } from "../services";

// The notifications module's services: the account's own centre, and the one
// door the other modules call to tell an account something.
export function notificationsServices(
  deps: ServiceDeps,
  listing: NotifyDeps["listing"],
) {
  return {
    notifications: new OwnNotifications(deps.notify, deps.issuer),
    notifier: new NotifyService({
      notify: deps.notify,
      accounts: deps.auth.accounts,
      listing,
      issuer: deps.issuer,
    }),
  };
}
