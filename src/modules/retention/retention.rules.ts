import { z } from "zod";

// The retention jobs (spec §7), one name each: what the queue's data says and
// what `RetentionService.run` dispatches on.
export const retentionJob = z.enum([
  "expiry-reminder",
  "expiry",
  "id-unclaimed",
  "id-data",
  "selfies",
  "logos",
  "destruction",
  "chats",
  "accepts",
  "settle",
  "trust",
  "embeddings",
]);
export type RetentionJob = z.infer<typeof retentionJob>;

// When each job fires (a cron in `TIME_ZONE`, or an interval): the nightly
// ones are spread over the small hours, the crash-recovery ones run often.
export const SCHEDULES = {
  "expiry-reminder": { cron: "0 2 * * *" },
  expiry: { cron: "5 * * * *" },
  "id-unclaimed": { cron: "20 2 * * *" },
  "id-data": { cron: "30 2 * * *" },
  selfies: { cron: "40 2 * * *" },
  logos: { cron: "45 2 * * *" },
  destruction: { cron: "50 2 * * *" },
  chats: { cron: "0 3 * * *" },
  trust: { cron: "10 3 * * *" },
  embeddings: { cron: "35 * * * *" },
  accepts: { every: "5m" },
  settle: { every: "10m" },
} as const satisfies Record<
  RetentionJob,
  { cron: string } | { every: "5m" | "10m" }
>;

export const TIME_ZONE = "Africa/Douala";

// How many stale trust scores one nightly run refreshes.
export const TRUST_BATCH = 500;

// How many listings one run of `embeddings` embeds at most; the next hour takes
// the rest. It keeps a run well inside the queue's timeout.
export const EMBEDDING_BATCH = 200;
