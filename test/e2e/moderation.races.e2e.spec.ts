import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { PLATFORM } from "@/auth/access";
import { mongo } from "@/config/db";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase, resetConfig } from "~/db";
import { fakeE164, signedIn } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { listingsAs } from "~/listings";
import { registerOf } from "~/register";
import { publishFound } from "~/search";

// Every moderation state change is one conditional write: under parallel
// calls one wins and the others are refused with the module's 409.

const REPORT_MUTATION = graphql(`
  mutation RaceReport($target: ReportTarget!, $targetId: String!, $reason: String!) {
    report(target: $target, targetId: $targetId, reason: $reason)
  }
`);
const DISMISS_MUTATION = graphql(`
  mutation RaceDismiss($id: ID!) { dismissReport(id: $id) { id } }
`);
const REMOVE_MUTATION = graphql(`
  mutation RaceRemove($reportId: ID!) { removeReportedListing(reportId: $reportId) { id } }
`);
const SUSPEND_MUTATION = graphql(`
  mutation RaceSuspend($accountId: ID!, $reason: String!) {
    suspendAccount(accountId: $accountId, reason: $reason)
  }
`);
const RESTORE_MUTATION = graphql(`
  mutation RaceRestore($accountId: ID!, $reason: String!) {
    restoreAccount(accountId: $accountId, reason: $reason)
  }
`);
const GRANT_MUTATION = graphql(`
  mutation RaceGrant($organisationId: ID!) { grantVerification(organisationId: $organisationId) }
`);
const REJECT_MUTATION = graphql(`
  mutation RaceReject($organisationId: ID!) { rejectVerification(organisationId: $organisationId) }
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

async function moderator(n: number) {
  const person = await signedIn(kit, { phone: fakeE164(n) });
  await kit.auth.permissions.grant(PLATFORM, "moderators", {
    type: "user",
    id: person.account.id,
  });
  return person;
}

const codes = (
  results: { errors?: readonly { extensions?: { code?: string } }[] }[],
) => results.map((r) => r.errors?.[0]?.extensions?.code ?? "ok").sort();

async function openReport() {
  const author = await listingsAs(kit, 1);
  const reporter = await listingsAs(kit, 2);
  const listing = await publishFound(author);
  await kit.client(reporter.token).query(REPORT_MUTATION, {
    variables: {
      target: "LISTING",
      targetId: listing._id.toHexString(),
      reason: "Suspect",
    },
  });
  const report = await mongo.db.reports.findFirst({ status: "OPEN" });
  return { author, reporter, listing, id: report?._id.toHexString() as string };
}

describe("reports", () => {
  test("five identical reports at once leave one open report", async () => {
    const author = await listingsAs(kit, 1);
    const reporter = await listingsAs(kit, 2);
    const listing = await publishFound(author);
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        kit.client(reporter.token).query(REPORT_MUTATION, {
          variables: {
            target: "LISTING",
            targetId: listing._id.toHexString(),
            reason: "Suspect",
          },
        }),
      ),
    );
    expect(codes(results)).toEqual(Array(5).fill("ok"));
    expect(await mongo.db.reports.count({})).toBe(1);
  });

  test("two moderators dismissing one report: one wins, one is report-not-open", async () => {
    const { id } = await openReport();
    const [a, b] = [await moderator(8), await moderator(9)];
    const results = await Promise.all(
      [a, b].map((m) =>
        kit.client(m.token).query(DISMISS_MUTATION, { variables: { id } }),
      ),
    );
    expect(codes(results)).toEqual(["moderation.errors.report-not-open", "ok"]);
    expect(await mongo.db.reports.count({ status: "DISMISSED" })).toBe(1);
  });

  test("a dismissal against a removal: one decision stands", async () => {
    const { id, listing } = await openReport();
    const [a, b] = [await moderator(8), await moderator(9)];
    const results = await Promise.all([
      kit.client(a.token).query(DISMISS_MUTATION, { variables: { id } }),
      kit
        .client(b.token)
        .query(REMOVE_MUTATION, { variables: { reportId: id } }),
    ]);
    expect(codes(results)).toEqual(["moderation.errors.report-not-open", "ok"]);
    const removed =
      (await mongo.db.listings.findById(listing._id))?.status === "REMOVED";
    expect(removed).toBe(
      (await mongo.db.reports.findFirst({}))?.status === "ACTIONED",
    );
  });
});

describe("suspensions", () => {
  test("two suspensions at once: one wins, one is already-suspended; two restores likewise", async () => {
    const target = await listingsAs(kit, 1);
    const [a, b] = [await moderator(8), await moderator(9)];
    const suspend = await Promise.all(
      [a, b].map((m) =>
        kit.client(m.token).query(SUSPEND_MUTATION, {
          variables: { accountId: target.viewer.id, reason: "Arnaque" },
        }),
      ),
    );
    expect(codes(suspend)).toEqual([
      "moderation.errors.already-suspended",
      "ok",
    ]);
    expect(await mongo.db.suspensions.count({ status: "ACTIVE" })).toBe(1);
    const restore = await Promise.all(
      [a, b].map((m) =>
        kit.client(m.token).query(RESTORE_MUTATION, {
          variables: { accountId: target.viewer.id, reason: "Erreur" },
        }),
      ),
    );
    expect(codes(restore)).toEqual(["moderation.errors.not-suspended", "ok"]);
    expect(await mongo.db.suspensions.count({ status: "ACTIVE" })).toBe(0);
  });
});

describe("verification", () => {
  test("a grant against a reject on one request: one decision stands", async () => {
    const { organisation } = await registerOf(kit, "poste-douala", 20);
    await mongo.db.organisations.raw.updateOne(
      { _id: organisation._id },
      {
        $set: {
          verificationStatus: "REQUESTED",
          verificationRequestedAt: new Date(),
          verificationDocuments: [{ key: crypto.randomUUID() }],
        },
      },
    );
    const organisationId = organisation._id.toHexString();
    const [a, b] = [await moderator(8), await moderator(9)];
    const results = await Promise.all([
      kit
        .client(a.token)
        .query(GRANT_MUTATION, { variables: { organisationId } }),
      kit
        .client(b.token)
        .query(REJECT_MUTATION, { variables: { organisationId } }),
    ]);
    expect(codes(results)).toEqual([
      "ok",
      "organisations.errors.verification-not-requested",
    ]);
    const done = await mongo.db.organisations.findById(organisation._id);
    expect(["VERIFIED", "REJECTED"]).toContain(
      done?.verificationStatus as string,
    );
    expect(done?.verifiedAt === null).toBe(
      done?.verificationStatus === "REJECTED",
    );
  });
});
