import { beforeEach, describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import { mongo } from "@/config/db";
import { clearDatabase } from "~/db";
import { refusal } from "~/refusals";
import { ModerationService } from "./moderation.service";
import { ReportsService } from "./reports.service";
import { SuspensionsService } from "./suspensions.service";

const MOD = { id: "01944444-4444-7444-8444-444444444444" } as Viewer;
const FINDER = "01966666-6666-7666-8666-666666666666";
const REPORTER = "01977777-7777-7777-8777-777777777777";
const KNOWN = "01999999-9999-7999-8999-999999999999";
const STAFF = "01988888-8888-7888-8888-888888888888";

let calls: string[];
let removeFails: boolean;
let setSuspendedFails: boolean;
let service: ModerationService;
let reports: ReportsService;

beforeEach(async () => {
  await clearDatabase();
  calls = [];
  removeFails = false;
  setSuspendedFails = false;
  reports = new ReportsService(mongo, {
    access: { isOrgAgent: async () => false },
    targets: {
      listing: async () => undefined,
      account: async () => true,
      organisation: async () => true,
    },
    now: () => new Date(),
  });
  service = new ModerationService({
    reports,
    suspensions: new SuspensionsService(mongo, () => new Date()),
    trust: {
      record: async (id, event) => {
        calls.push(`trust:${id}:${event.kind}`);
      },
    },
    audit: {
      record: async (entry) => {
        calls.push(`audit:${entry.action}`);
        return true;
      },
      recordRead: async () => undefined,
    },
    access: {
      moderators: async () => [],
      setModerator: async () => undefined,
      isStaff: async (account) => account.id === STAFF,
    },
    listings: {
      remove: async () => {
        if (removeFails) throw new Error("gone");
        calls.push("listing.remove");
        return undefined as never;
      },
    },
    accounts: {
      find: async (id: string) => ({ id }) as never,
      lookup: async (id: string) => (id === KNOWN ? ({ id } as Viewer) : null),
      search: async (term: string | null) => {
        calls.push(`search:${term}`);
        return undefined as never;
      },
      setSuspended: async () => {
        if (setSuspendedFails) throw new Error("janus down");
      },
    },
    notifier: { notify: async () => undefined as never },
    verification: {
      grant: async () => undefined,
      reject: async () => undefined,
      revoke: async () => undefined,
    },
  });
});

async function report(
  target: "LISTING" | "ACCOUNT",
  over: { targetId?: string; reporterId?: string; reportedId?: string } = {},
) {
  const targetId = over.targetId ?? new ObjectId().toHexString();
  await reports.record({
    target,
    targetId,
    reason: "bad",
    reporterId: over.reporterId ?? REPORTER,
    reportedId: over.reportedId ?? FINDER,
    auto: false,
  });
  const stored = await mongo.db.reports.findFirst({
    targetId,
    reporterId: over.reporterId ?? REPORTER,
  });
  if (stored === undefined) throw new Error("not stored");
  return stored;
}

const idOf = (one: { _id: ObjectId }) => one._id.toHexString();

describe("removeListing", () => {
  test("actions the report and the others on the listing, then penalises the author", async () => {
    const targetId = new ObjectId().toHexString();
    const first = await report("LISTING", { targetId });
    const second = await report("LISTING", { targetId, reporterId: FINDER });
    const done = await service.removeListing(MOD, idOf(first), "note");
    expect(done.status).toBe("ACTIONED");
    expect((await mongo.db.reports.findById(second._id))?.status).toBe(
      "ACTIONED",
    );
    expect(calls).toContain(`trust:${FINDER}:upheld-report`);
    expect(calls).toContain("audit:listing.remove");
  });

  test("a listing that cannot be removed reopens the report", async () => {
    const first = await report("LISTING");
    removeFails = true;
    await expect(service.removeListing(MOD, idOf(first), null)).rejects.toThrow(
      "gone",
    );
    expect((await mongo.db.reports.findById(first._id))?.status).toBe("OPEN");
  });

  test("the loser of two removals gets report-not-open", async () => {
    const first = await report("LISTING");
    const results = await Promise.allSettled([
      service.removeListing(MOD, idOf(first), null),
      service.removeListing(MOD, idOf(first), null),
    ]);
    const lost = results.filter((one) => one.status === "rejected");
    expect(lost).toHaveLength(1);
    const error = await refusal(
      Promise.reject((lost[0] as PromiseRejectedResult).reason),
    );
    expect(error.extensions["code"]).toBe("moderation.errors.report-not-open");
  });

  test("a failing closeOthers never undoes the removal", async () => {
    const first = await report("LISTING");
    reports.closeOthers = async () => {
      throw new Error("boom");
    };
    const done = await service.removeListing(MOD, idOf(first), null);
    expect(done.status).toBe("ACTIONED");
  });

  test("an account report is not a listing report", async () => {
    const first = await report("ACCOUNT", { targetId: FINDER });
    const error = await refusal(service.removeListing(MOD, idOf(first), null));
    expect(error.extensions["code"]).toBe("validation.errors.invalid-input");
  });

  test("a report about the moderator is refused as own-report", async () => {
    const first = await report("LISTING", { reportedId: MOD.id });
    const error = await refusal(service.removeListing(MOD, idOf(first), null));
    expect(error.extensions["code"]).toBe("moderation.errors.own-report");
  });
});

describe("suspend", () => {
  test("suspends the reported account and actions the report", async () => {
    const first = await report("ACCOUNT", { targetId: FINDER });
    await service.suspend(MOD, {
      accountId: FINDER,
      reason: "fraud",
      reportId: idOf(first),
    });
    expect((await mongo.db.reports.findById(first._id))?.status).toBe(
      "ACTIONED",
    );
    expect(calls).toContain(`trust:${FINDER}:suspension`);
    expect(calls).toContain(`trust:${FINDER}:upheld-report`);
  });

  test("a report about another account than the one suspended is invalid", async () => {
    const first = await report("ACCOUNT", { targetId: FINDER });
    const error = await refusal(
      service.suspend(MOD, {
        accountId: REPORTER,
        reason: "fraud",
        reportId: idOf(first),
      }),
    );
    expect(error.extensions["code"]).toBe("validation.errors.invalid-input");
    expect((await mongo.db.reports.findById(first._id))?.status).toBe("OPEN");
  });

  test("janus failing takes the suspension and the decision back", async () => {
    const first = await report("ACCOUNT", { targetId: FINDER });
    setSuspendedFails = true;
    await expect(
      service.suspend(MOD, {
        accountId: FINDER,
        reason: "fraud",
        reportId: idOf(first),
      }),
    ).rejects.toThrow("janus down");
    expect((await mongo.db.reports.findById(first._id))?.status).toBe("OPEN");
    expect(
      await new SuspensionsService(mongo, () => new Date()).isSuspended(FINDER),
    ).toBe(false);
    setSuspendedFails = false;
    await service.suspend(MOD, { accountId: FINDER, reason: "fraud" });
  });

  test("a moderator suspending themselves gets own-account", async () => {
    const error = await refusal(
      service.suspend(MOD, { accountId: MOD.id, reason: "x" }),
    );
    expect(error.extensions["code"]).toBe("moderation.errors.own-account");
  });

  test("a staff account is refused", async () => {
    const error = await refusal(
      service.suspend(MOD, { accountId: STAFF, reason: "x" }),
    );
    expect(error.extensions["code"]).toBe("moderation.errors.staff-account");
  });

  test("suspend with a report and its dismissal at once give one winner", async () => {
    const first = await report("ACCOUNT", { targetId: FINDER });
    const results = await Promise.allSettled([
      service.suspend(MOD, {
        accountId: FINDER,
        reason: "fraud",
        reportId: idOf(first),
      }),
      service.dismiss(MOD, idOf(first), null),
    ]);
    expect(results.filter((one) => one.status === "fulfilled")).toHaveLength(1);
  });
});

describe("dismiss", () => {
  test("a report about the moderator is refused as own-report", async () => {
    const first = await report("ACCOUNT", { reportedId: MOD.id });
    const error = await refusal(service.dismiss(MOD, idOf(first), null));
    expect(error.extensions["code"]).toBe("moderation.errors.own-report");
  });
});

describe("decideVerification", () => {
  test("a revocation needs a reason", async () => {
    const error = await refusal(
      service.decideVerification(
        MOD,
        "revoke",
        new ObjectId().toHexString(),
        null,
      ),
    );
    expect(error.extensions["code"]).toBe("validation.errors.invalid-input");
  });

  test("a note that is too long is refused for a grant", async () => {
    const error = await refusal(
      service.decideVerification(
        MOD,
        "grant",
        new ObjectId().toHexString(),
        "x".repeat(5000),
      ),
    );
    expect(error.extensions["code"]).toBe("validation.errors.invalid-input");
  });

  test("a valid decision is audited", async () => {
    await service.decideVerification(
      MOD,
      "grant",
      new ObjectId().toHexString(),
      null,
    );
    expect(calls).toContain("audit:organisation.grant");
  });
});

describe("the account lookups", () => {
  test("account answers a known id and refuses an unknown or erased one", async () => {
    expect((await service.account(KNOWN)).id).toBe(KNOWN);
    const error = await refusal(service.account(STAFF));
    expect(error.extensions["code"]).toBe(
      "moderation.errors.account-not-found",
    );
  });

  test("accounts trims the search and lists every account when it is blank", async () => {
    await service.accounts("  awa ", { first: 20, after: null });
    await service.accounts("   ", { first: 20, after: null });
    await service.accounts(undefined, { first: 20, after: null });
    expect(calls).toEqual(["search:awa", "search:null", "search:null"]);
  });
});
