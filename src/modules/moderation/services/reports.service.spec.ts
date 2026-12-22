import { beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import { mongo } from "@/config/db";
import { clearDatabase } from "~/db";
import { refusal } from "~/refusals";
import { ReportsService } from "./reports.service";

const MOD = { id: "01944444-4444-7444-8444-444444444444" } as Viewer;
const OTHER_MOD = { id: "01955555-5555-7555-8555-555555555555" } as Viewer;
const FINDER = "01966666-6666-7666-8666-666666666666";
const REPORTER = "01977777-7777-7777-8777-777777777777";

let agentOf: Set<string>;
let reports: ReportsService;

beforeEach(async () => {
  await clearDatabase();
  agentOf = new Set();
  reports = new ReportsService(mongo, {
    access: {
      isOrgAgent: async (viewer: Viewer, orgId: ObjectId) =>
        agentOf.has(`${viewer.id}:${orgId.toHexString()}`),
    },
    targets: {
      listing: async () => undefined,
      account: async () => true,
      organisation: async () => true,
    },
    now: () => new Date(),
  });
});

const open = async (
  over: {
    targetId?: string;
    reportedId?: string | null;
    orgId?: ObjectId | null;
    reporterId?: string;
  } = {},
) => {
  const targetId = over.targetId ?? new ObjectId().toHexString();
  await reports.record({
    target: "LISTING",
    targetId,
    reason: "fake",
    reporterId: over.reporterId ?? REPORTER,
    reportedId: over.reportedId === undefined ? FINDER : over.reportedId,
    orgId: over.orgId ?? null,
    auto: false,
  });
  const stored = await mongo.db.reports.findFirst({ targetId });
  if (stored === undefined) throw new Error("not stored");
  return stored;
};

describe("decide", () => {
  test("the winner of two decisions at once is one, the loser is report-not-open", async () => {
    const report = await open();
    const results = await Promise.allSettled([
      reports.decide(report, "DISMISSED", MOD.id, null),
      reports.decide(report, "ACTIONED", OTHER_MOD.id, null),
    ]);
    const lost = results.filter((one) => one.status === "rejected");
    expect(lost).toHaveLength(1);
    const error = await refusal(
      Promise.reject((lost[0] as PromiseRejectedResult).reason),
    );
    expect(error.extensions["code"]).toBe("moderation.errors.report-not-open");
  });

  test("a decided report cannot be decided again", async () => {
    const report = await open();
    await reports.decide(report, "DISMISSED", MOD.id, "ok");
    const error = await refusal(
      reports.decide(report, "ACTIONED", MOD.id, null),
    );
    expect(error.extensions["params"]).toEqual({ status: "DISMISSED" });
  });
});

describe("reopen", () => {
  test("puts a decided report back to OPEN for the moderator who held it", async () => {
    const report = await open();
    await reports.decide(report, "ACTIONED", MOD.id, "note");
    await reports.reopen(report, MOD.id);
    expect(await mongo.db.reports.findById(report._id)).toMatchObject({
      status: "OPEN",
      handledBy: null,
      note: null,
    });
  });

  test("leaves a report that another moderator decided", async () => {
    const report = await open();
    await reports.decide(report, "ACTIONED", OTHER_MOD.id, null);
    await reports.reopen(report, MOD.id);
    expect((await mongo.db.reports.findById(report._id))?.status).toBe(
      "ACTIONED",
    );
  });
});

describe("closeOthers", () => {
  test("actions the other open reports of the target and counts them", async () => {
    const targetId = new ObjectId().toHexString();
    const first = await open({ targetId });
    for (const reporterId of [FINDER, OTHER_MOD.id]) {
      await open({ targetId, reporterId });
    }
    await reports.decide(first, "ACTIONED", MOD.id, "same");
    expect(await reports.closeOthers(first, MOD.id, "same")).toBe(2);
    expect(await reports.closeOthers(first, MOD.id, "same")).toBe(0);
  });
});

describe("a reported moderator's view", () => {
  test("the queue leaves out the reports about them and their organisation", async () => {
    const orgId = new ObjectId();
    agentOf.add(`${MOD.id}:${orgId.toHexString()}`);
    const about = await open({ reportedId: MOD.id });
    const ofOrg = await open({ orgId });
    const other = await open();
    const page = await reports.queue("OPEN", { first: 10, after: null }, MOD);
    const ids = page.edges.map((edge) => edge.node._id.toHexString());
    expect(ids).toEqual([other._id.toHexString()]);
    expect(ids).not.toContain(about._id.toHexString());
    expect(ids).not.toContain(ofOrg._id.toHexString());
    expect(page.totalCount).toBe(1);
    const others = await reports.queue(
      "OPEN",
      { first: 10, after: null },
      OTHER_MOD,
    );
    expect(others.totalCount).toBe(3);
  });

  test("requireFor refuses them with own-report", async () => {
    const orgId = new ObjectId();
    agentOf.add(`${MOD.id}:${orgId.toHexString()}`);
    for (const report of [
      await open({ reportedId: MOD.id }),
      await open({ orgId }),
    ]) {
      const error = await refusal(
        reports.requireFor(report._id.toHexString(), MOD),
      );
      expect(error.extensions["code"]).toBe("moderation.errors.own-report");
    }
    const fine = await open();
    expect((await reports.requireFor(fine._id.toHexString(), MOD))._id).toEqual(
      fine._id,
    );
  });
});

describe("queue", () => {
  test("narrowed by target, counts and pages that target alone", async () => {
    await open();
    await reports.record({
      target: "ACCOUNT",
      targetId: REPORTER,
      reason: "fake",
      reporterId: null,
      reportedId: REPORTER,
      auto: false,
    });
    const page = { first: 5, after: null };
    const accounts = await reports.queue("OPEN", page, MOD, "ACCOUNT");
    expect(accounts.totalCount).toBe(1);
    expect(accounts.edges[0]?.node.target).toBe("ACCOUNT");
    const all = await reports.queue("OPEN", page, MOD);
    expect(all.totalCount).toBe(2);
  });
});
