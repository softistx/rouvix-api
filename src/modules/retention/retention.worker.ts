import { bindQueue } from "@softistx/redis";
import type { AppRedis } from "@/config/redis";
import { retentionQueue } from "./retention.queue";
import type { RetentionService } from "./services";

// Starts the worker that runs the retention jobs: the queue's schedules fire
// only while a worker runs, so the server starts one per process (the queue
// runs one occurrence at a time across processes). Answers it, to close at
// stop.
export function startRetention(
  redis: Pick<AppRedis, "client">,
  retention: Pick<RetentionService, "run">,
) {
  return bindQueue(redis.client, retentionQueue).work(async ({ data }) => {
    await retention.run(data.job);
  });
}
