import type { AppMongo } from "@/config/db";
import {
  NoticesService,
  type NotifyDeps,
  NotifyService,
  PushSubscriptions,
  SettingsService,
} from "../notifications";

import type { ServiceDeps } from "../services";

// The notifications module's services: the three an account reads and writes,
// and the one door the later slices call to tell an account something.
export function notificationsServices(
  mongo: AppMongo,
  deps: ServiceDeps,
  listing: NotifyDeps["listing"],
) {
  const notices = new NoticesService(mongo, deps.now);
  const settings = new SettingsService(mongo, deps.auth, deps.now);
  const subscriptions = new PushSubscriptions(
    mongo,
    deps.push.available,
    deps.now,
  );
  return {
    notices,
    settings,
    subscriptions,
    notifier: new NotifyService({
      auth: deps.auth,
      notices,
      settings,
      subscriptions,
      push: deps.push,
      mailer: deps.mailer,
      background: deps.background,
      listing,
      mail: deps.mail,
    }),
  };
}
