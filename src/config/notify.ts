import type { Address, Mailer } from "@softistx/mail";
import {
  createNotify,
  type Dispatcher,
  type NotifyOptions,
} from "@softistx/notify";
import {
  bindNotifyQueues,
  createRedisDispatcher,
  startNotifyWorkers,
} from "@softistx/notify/redis";
import { createNoticeStore } from "@softistx/notify-mongo";
import { checkEndpoint } from "@softistx/push";
import type { Auth } from "@/auth/auth";
import {
  accountRecipients,
  catalogue,
  type NotificationKind,
  type Notifier,
  renderNotice,
} from "@/modules/notifications";
import type { Background } from "@/shared/background";
import type { AppMongo } from "./db";
import type { AppRedis } from "./redis";

// The push services a browser's subscription may name: a subscription pointing
// anywhere else is refused before it is stored, so the API never posts to an
// address a client chose (an SSRF guard).
export const PUSH_HOSTS = [
  "fcm.googleapis.com",
  "*.push.services.mozilla.com",
  "web.push.apple.com",
  "*.notify.windows.com",
];

export interface NotifyServerDeps {
  mongo: Pick<AppMongo, "db">;
  accounts: Pick<Auth["accounts"], "find">;
  // Present: deliveries are queued in Redis and worked by this process
  // (`notifyWorkers`). Absent: they run in the background of the request.
  redis?: Pick<AppRedis, "client"> | undefined;
  // Absent without a VAPID key file: push is then unavailable.
  push?: NotifyOptions<NotificationKind>["push"] | undefined;
  mailer: Pick<Mailer, "send">;
  from: Address;
  // Mail goes out only where it is https, as the package requires for links.
  uiUrl: string;
  issuer: string;
  background: Pick<Background, "run">;
  now?: (() => Date) | undefined;
  // A spec's own takes the place of the server's.
  dispatcher?: Dispatcher | undefined;
}

// The notify service the app's notifications are built on.
export function serverNotify(deps: NotifyServerDeps): Notifier {
  let notify: Notifier | undefined;
  const dispatcher: Dispatcher =
    deps.dispatcher ??
    (deps.redis
      ? createRedisDispatcher(bindNotifyQueues(deps.redis.client))
      : {
          enqueue: async (job) => {
            deps.background.run("notify.deliver", async () => {
              await notify?.deliver(job);
            });
          },
        });
  const mail: Pick<NotifyOptions, "mail" | "baseUrl"> = deps.uiUrl.startsWith(
    "https://",
  )
    ? {
        mail: {
          send: (message) => deps.mailer.send({ from: deps.from, ...message }),
        },
        baseUrl: new URL(deps.uiUrl).origin,
      }
    : {};
  notify = createNotify<NotificationKind>({
    catalogue,
    store: createNoticeStore(deps.mongo.db),
    // A queue that is down never fails what the notice announces.
    dispatcher: {
      enqueue: (job) =>
        dispatcher.enqueue(job).catch((error: unknown) => {
          console.error("rouvix-api: notice not queued", error);
        }),
    },
    render: renderNotice,
    recipients: accountRecipients(deps),
    checkEndpoint: (endpoint) =>
      checkEndpoint(endpoint, { allowedHosts: PUSH_HOSTS }),
    onWarning: (warning) =>
      console.error("rouvix-api: notify warning", warning),
    ...(deps.push && { push: deps.push }),
    ...(deps.now && { clock: deps.now }),
    ...mail,
  });
  return notify;
}

// The queue workers of the deliveries, started in the API process.
export const notifyWorkers = (
  redis: Pick<AppRedis, "client">,
  notify: Notifier,
) =>
  startNotifyWorkers(notify, bindNotifyQueues(redis.client), {
    concurrency: { deliver: 2, push: 4, mail: 2 },
    onFailed: (failure) =>
      console.error(
        `rouvix-api: notify job failed for good: ${JSON.stringify(failure)}`,
      ),
  });
