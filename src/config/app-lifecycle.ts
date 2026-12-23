import { startLabelWorker } from "@/modules/config";
import { retentionStarter } from "@/modules/server-retention";
import type { AppPorts } from "./app-ports";
import { notifyWorkers } from "./notify";
import { redis } from "./redis";

// What `createApp` starts with the server and closes with it: the countries'
// first read, the retention jobs, the label translation worker and the notice
// deliveries (none for a spec that gives its own notify service).
export function appLifecycle(
  { deps }: Pick<AppPorts, "deps">,
  { ownNotify }: { ownNotify: boolean },
) {
  const { mongo, translation, notify, countryDirectory } = deps;
  const worker = retentionStarter(redis, {
    ...deps,
    background: deps.auth.background,
  });
  let retention: ReturnType<NonNullable<typeof worker>> | undefined;
  let labels: ReturnType<typeof startLabelWorker>;
  let deliveries: ReturnType<typeof notifyWorkers> | undefined;
  return {
    start: () => {
      void countryDirectory.refresh();
      retention = worker?.();
      labels = startLabelWorker(mongo, translation);
      if (redis && !ownNotify) deliveries = notifyWorkers(redis, notify);
    },
    stop: async () => {
      await retention?.close();
      await translation.settled();
      await labels?.close();
      await deliveries?.stop({ grace: "10s" });
      await mongo.close();
      await redis?.close();
    },
  };
}
