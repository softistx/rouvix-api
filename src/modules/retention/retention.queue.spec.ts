import { describe, expect, test } from "bun:test";
import { retentionQueue } from "./retention.queue";
import { retentionJob, SCHEDULES, TIME_ZONE } from "./retention.rules";

describe("retentionQueue", () => {
  test("has one schedule per job, each carrying its own job name", () => {
    const { schedules } = retentionQueue;
    expect(schedules.map((s) => s.id).sort()).toEqual(
      [...retentionJob.options].sort(),
    );
    for (const schedule of schedules) {
      expect(JSON.parse(schedule.data)).toEqual({ job: schedule.id });
    }
  });

  test("the crash-recovery jobs run on an interval, the rest on a cron in the app's zone", () => {
    expect(SCHEDULES.accepts).toEqual({ every: "5m" });
    expect(SCHEDULES.settle).toEqual({ every: "10m" });
    const crons = retentionQueue.schedules.filter((s) => s.kind === "cron");
    expect(crons.length).toBe(10);
    for (const schedule of crons) {
      expect(schedule.timezone).toBe(TIME_ZONE);
    }
  });

  test("its schema refuses an unknown job", () => {
    expect(retentionQueue.schema.safeParse({ job: "nope" }).success).toBe(
      false,
    );
  });
});
