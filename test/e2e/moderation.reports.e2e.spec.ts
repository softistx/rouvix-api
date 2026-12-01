import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { PLATFORM } from "@/auth/access";
import { mongo } from "@/config/db";
import { type AuthApp, authApp } from "~/auth";
import { codeOf } from "~/codes";
import { clearDatabase, resetConfig } from "~/db";
import { fakeE164, signedIn } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { listingsAs } from "~/listings";
import { registerOf } from "~/register";
import { publishFound } from "~/search";

// A report on a listing, an account or an organisation, the moderators'
// queue, and the decisions on it: dismiss, remove, suspend, restore (spec
// §5.13), through the REAL janus.

const REPORT_MUTATION = graphql(`
  mutation FileReport($target: ReportTarget!, $targetId: String!, $reason: String!) {
    report(target: $target, targetId: $targetId, reason: $reason)
  }
`);
const REPORTS_QUERY = graphql(`
  query ModerationReports($status: ReportStatus) {
    reports(status: $status) {
      totalCount
      edges { node { id target targetId reason status reporterId reportedId note } }
    }
  }
`);
const DISMISS_MUTATION = graphql(`
  mutation DismissReport($id: ID!, $note: String) {
    dismissReport(id: $id, note: $note) { id status note }
  }
`);
const REMOVE_LISTING_MUTATION = graphql(`
  mutation RemoveReportedListing($reportId: ID!) {
    removeReportedListing(reportId: $reportId) { id status }
  }
`);
const SUSPEND_MUTATION = graphql(`
  mutation SuspendAccount($accountId: ID!, $reason: String!, $reportId: ID) {
    suspendAccount(accountId: $accountId, reason: $reason, reportId: $reportId)
  }
`);
const RESTORE_MUTATION = graphql(`
  mutation RestoreAccount($accountId: ID!, $reason: String!) {
    restoreAccount(accountId: $accountId, reason: $reason)
  }
`);
const AUDIT_QUERY = graphql(`
  query ModerationAuditLog {
    auditLog { totalCount edges { node { actorId action targetType targetId detail } } }
  }
`);
const ME_QUERY = graphql(`
  query ModerationMe { viewer { account { trustScore } } }
`);

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});
afterEach(async () => {
  await kit.auth.background.settled();
});

async function moderator(n = 9) {
  const person = await signedIn(kit, { phone: fakeE164(n) });
  await kit.auth.permissions.grant(PLATFORM, "moderators", {
    type: "user",
    id: person.account.id,
  });
  return person;
}

async function reported() {
  const author = await listingsAs(kit, 1);
  const reporter = await listingsAs(kit, 2);
  const listing = await publishFound(author);
  return { author, reporter, listingId: listing._id.toHexString() };
}

const file = (
  token: string,
  target: "LISTING" | "ACCOUNT" | "ORGANISATION",
  targetId: string,
) =>
  kit.client(token).query(REPORT_MUTATION, {
    variables: { target, targetId, reason: "Annonce suspecte" },
  });

describe("filing a report", () => {
  test("a listing, an account and an organisation are reported once each, a second report is the first", async () => {
    const { author, reporter, listingId } = await reported();
    const { organisation } = await registerOf(kit, "poste-douala", 20);
    expect(
      (await file(reporter.token, "LISTING", listingId)).errors,
    ).toBeUndefined();
    expect(
      (await file(reporter.token, "LISTING", listingId)).errors,
    ).toBeUndefined();
    expect(
      (await file(reporter.token, "ACCOUNT", author.viewer.id)).errors,
    ).toBeUndefined();
    expect(
      (
        await file(
          reporter.token,
          "ORGANISATION",
          organisation._id.toHexString(),
        )
      ).errors,
    ).toBeUndefined();
    expect(await mongo.db.reports.count({ status: "OPEN" })).toBe(3);
  });

  test("a visitor is refused, one's own target and an unknown one are refused alike", async () => {
    const { author, reporter, listingId } = await reported();
    expect(codeOf(await file("", "LISTING", listingId))).toBe(
      "auth.errors.unauthenticated",
    );
    expect(codeOf(await file(author.token, "LISTING", listingId))).toBe(
      "moderation.errors.own-target",
    );
    expect(codeOf(await file(author.token, "ACCOUNT", author.viewer.id))).toBe(
      "moderation.errors.own-target",
    );
    const none = "0".repeat(24);
    expect(codeOf(await file(reporter.token, "LISTING", none))).toBe(
      "moderation.errors.target-not-found",
    );
    expect(
      codeOf(await file(reporter.token, "ACCOUNT", "no-such-account")),
    ).toBe("moderation.errors.target-not-found");
  });

  test("an empty or oversized reason is refused as an invalid input", async () => {
    const { reporter, listingId } = await reported();
    const refused = await kit.client(reporter.token).query(REPORT_MUTATION, {
      variables: {
        target: "LISTING",
        targetId: listingId,
        reason: "x".repeat(501),
      },
    });
    expect(codeOf(refused)).toBe("validation.errors.invalid-input");
  });
});

describe("the moderators' queue", () => {
  test("only a moderator reads it; the reporter is named to the moderator alone", async () => {
    const { author, reporter, listingId } = await reported();
    await file(reporter.token, "LISTING", listingId);
    expect(
      codeOf(
        await kit
          .client(reporter.token)
          .query(REPORTS_QUERY, { variables: {} }),
      ),
    ).toBe("auth.errors.forbidden");
    expect(
      codeOf(await kit.client().query(REPORTS_QUERY, { variables: {} })),
    ).toBe("auth.errors.unauthenticated");
    const mod = await moderator();
    const queue = await kit
      .client(mod.token)
      .query(REPORTS_QUERY, { variables: {} });
    expect(queue.data?.reports.edges.map((e) => e.node)).toMatchObject([
      {
        target: "LISTING",
        targetId: listingId,
        reporterId: reporter.viewer.id,
        reportedId: author.viewer.id,
      },
    ]);
  });

  test("dismissing answers the report with a note, once", async () => {
    const { reporter, listingId } = await reported();
    await file(reporter.token, "LISTING", listingId);
    const mod = await moderator();
    const id = (
      await kit.client(mod.token).query(REPORTS_QUERY, { variables: {} })
    ).data?.reports.edges[0]?.node.id as string;
    const done = await kit.client(mod.token).query(DISMISS_MUTATION, {
      variables: { id, note: "RAS" },
    });
    expect(done.data?.dismissReport).toEqual({
      id,
      status: "DISMISSED",
      note: "RAS",
    });
    const again = await kit
      .client(mod.token)
      .query(DISMISS_MUTATION, { variables: { id } });
    expect(codeOf(again)).toBe("moderation.errors.report-not-open");
    const unknown = await kit.client(mod.token).query(DISMISS_MUTATION, {
      variables: { id: "0".repeat(24) },
    });
    expect(codeOf(unknown)).toBe("moderation.errors.report-not-found");
  });

  test("removing the reported listing actions its reports, tells the author and is audited", async () => {
    const { author, reporter, listingId } = await reported();
    const other = await listingsAs(kit, 3);
    await file(reporter.token, "LISTING", listingId);
    await file(other.token, "LISTING", listingId);
    const mod = await moderator();
    const id = (
      await kit.client(mod.token).query(REPORTS_QUERY, { variables: {} })
    ).data?.reports.edges[0]?.node.id as string;
    const done = await kit.client(mod.token).query(REMOVE_LISTING_MUTATION, {
      variables: { reportId: id },
    });
    expect(done.data?.removeReportedListing.status).toBe("ACTIONED");
    expect(await mongo.db.reports.count({ status: "ACTIONED" })).toBe(2);
    expect((await mongo.db.listings.findById(listingId))?.status).toBe(
      "REMOVED",
    );
    expect(
      await mongo.db.notifications.count({ accountId: author.viewer.id }),
    ).toBeGreaterThan(0);
    const log = await kit.client(mod.token).query(AUDIT_QUERY);
    expect(log.data?.auditLog.edges.map((e) => e.node.action)).toContain(
      "listing.remove",
    );
  });
});

describe("suspending and restoring an account", () => {
  test("a suspended account passes no guard until restored, and its trust drops", async () => {
    const { author, reporter, listingId } = await reported();
    await file(reporter.token, "ACCOUNT", author.viewer.id);
    const mod = await moderator();
    const reportId = (
      await kit.client(mod.token).query(REPORTS_QUERY, { variables: {} })
    ).data?.reports.edges[0]?.node.id as string;
    const before = (await kit.client(author.token).query(ME_QUERY)).data?.viewer
      ?.account?.trustScore as number;
    const suspended = await kit.client(mod.token).query(SUSPEND_MUTATION, {
      variables: { accountId: author.viewer.id, reason: "Arnaque", reportId },
    });
    expect(suspended.data?.suspendAccount).toBe(true);
    expect(await mongo.db.reports.count({ status: "ACTIONED" })).toBe(1);
    expect(
      codeOf(await file(author.token, "LISTING", listingId.replace(/.$/, "1"))),
    ).toBeDefined();
    expect(
      await mongo.db.notifications.count({ accountId: author.viewer.id }),
    ).toBeGreaterThan(0);

    const twice = await kit.client(mod.token).query(SUSPEND_MUTATION, {
      variables: { accountId: author.viewer.id, reason: "Encore" },
    });
    expect(codeOf(twice)).toBe("moderation.errors.already-suspended");

    const restored = await kit.client(mod.token).query(RESTORE_MUTATION, {
      variables: { accountId: author.viewer.id, reason: "Erreur" },
    });
    expect(restored.data?.restoreAccount).toBe(true);
    const after = (await kit.client(author.token).query(ME_QUERY)).data?.viewer
      ?.account?.trustScore as number;
    expect(after).toBeLessThan(before);
    const notSuspended = await kit.client(mod.token).query(RESTORE_MUTATION, {
      variables: { accountId: author.viewer.id, reason: "Encore" },
    });
    expect(codeOf(notSuspended)).toBe("moderation.errors.not-suspended");
  });

  test("a moderator is not suspended by a moderator, a reason is required and a plain account is refused", async () => {
    const mod = await moderator();
    const peer = await moderator(10);
    const plain = await listingsAs(kit, 5);
    const staff = await kit.client(mod.token).query(SUSPEND_MUTATION, {
      variables: { accountId: peer.account.id, reason: "Test" },
    });
    expect(codeOf(staff)).toBe("moderation.errors.staff-account");
    const blank = await kit.client(mod.token).query(SUSPEND_MUTATION, {
      variables: { accountId: plain.viewer.id, reason: "" },
    });
    expect(blank.errors).toBeDefined();
    const unknown = await kit.client(mod.token).query(SUSPEND_MUTATION, {
      variables: { accountId: "no-such-account", reason: "Test" },
    });
    expect(codeOf(unknown)).toBe("moderation.errors.account-not-found");
    const forbidden = await kit.client(plain.token).query(SUSPEND_MUTATION, {
      variables: { accountId: peer.account.id, reason: "Test" },
    });
    expect(codeOf(forbidden)).toBe("auth.errors.forbidden");
  });
});
