import { defineQueue } from "@softistx/redis";
import { z } from "zod";
import { retentionJob, SCHEDULES, TIME_ZONE } from "./retention.rules";

const data = z.object({ job: retentionJob });

// One occurrence of each job is one job of the queue: every schedule fires
// only while a worker runs, and a run that fails is tried once more.
export const retentionQueue = defineQueue({
  name: "retention",
  schema: data,
  attempts: 2,
  timeout: "10m",
  schedules: Object.fromEntries(
    retentionJob.options.map((job) => {
      const when = SCHEDULES[job];
      return [
        job,
        "cron" in when
          ? { cron: when.cron, timezone: TIME_ZONE, data: { job } }
          : { every: when.every, data: { job } },
      ];
    }),
  ),
});
