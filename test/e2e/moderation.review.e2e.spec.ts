import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { PLATFORM } from "@/auth/access";
import { mongo } from "@/config/db";
import { type AuthApp, authApp } from "~/auth";
import { foundCni, selfieOf } from "~/claims";
import { codeOf } from "~/codes";
import { clearDatabase, resetConfig } from "~/db";
import { fakeE164, signedIn } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { listingsAs } from "~/listings";
import { registerOf } from "~/register";
import { publishFound } from "~/search";

// The review round of the moderation slice: a reported moderator neither
// sees nor decides the report on themselves or their organisation, the
// remaining races, the register cap that follows the badge, and a failed
// claim proof that lowers the trust.

const FILE_REPORT_MUTATION = graphql(`
  mutation ReviewFileReport($target: ReportTarget!, $targetId: String!, $reason: String!) {
    report(target: $target, targetId: $targetId, reason: $reason)
  }
`);
const REVIEW_REPORTS_QUERY = graphql(`
  query ReviewReports { reports { totalCount edges { node { id reporterId } } } }
`);
const REVIEW_DISMISS_MUTATION = graphql(`
  mutation ReviewDismiss($id: ID!) { dismissReport(id: $id) { id } }
`);
const REVIEW_REMOVE_MUTATION = graphql(`
  mutation ReviewRemove($reportId: ID!) { removeReportedListing(reportId: $reportId) { id } }
`);
const REVIEW_SUSPEND_MUTATION = graphql(`
  mutation ReviewSuspend($accountId: ID!, $reason: String!, $reportId: ID) {
    suspendAccount(accountId: $accountId, reason: $reason, reportId: $reportId)
  }
`);
const REVIEW_GRANT_MUTATION = graphql(`
  mutation ReviewGrant($organisationId: ID!) { grantVerification(organisationId: $organisationId) }
`);
const REVIEW_REJECT_MUTATION = graphql(`
  mutation ReviewReject($organisationId: ID!) { rejectVerification(organisationId: $organisationId) }
`);
const REVIEW_REVOKE_MUTATION = graphql(`
  mutation ReviewRevoke($organisationId: ID!, $reason: String!) {
    revokeVerification(organisationId: $organisationId, reason: $reason)
  }
`);
const REVIEW_RECEIVE_MUTATION = graphql(`
  mutation ReviewReceive($slug: String!, $input: RegisterIntakeInput!) {
    receiveRegisterItem(slug: $slug, input: $input) { id }
  }
`);
const REVIEW_PUBLISH_MUTATION = graphql(`
  mutation ReviewPublish($slug: String!, $id: ID!, $input: RegisterPublishInput!) {
    publishRegisterEntry(slug: $slug, id: $id, input: $input) { id listingId }
  }
`);
const REVIEW_CLAIM_MUTATION = graphql(`
  mutation ReviewClaim($input: CreateClaimInput!) { createClaim(input: $input) { id } }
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

async function grantModerator(id: string) {
  await kit.auth.permissions.grant(PLATFORM, "moderators", {
    type: "user",
    id,
  });
}

async function moderator(n: number) {
  const person = await signedIn(kit, { phone: fakeE164(n) });
  await grantModerator(person.account.id);
  return person;
}

const codes = (
  results: { errors?: readonly { extensions?: { code?: string } }[] }[],
) => results.map((r) => r.errors?.[0]?.extensions?.code ?? "ok").sort();

const report = (token: string, listingId: string) =>
  kit.client(token).query(FILE_REPORT_MUTATION, {
    variables: { target: "LISTING", targetId: listingId, reason: "Suspect" },
  });

const openReportId = async () =>
  (
    await mongo.db.reports.findFirst({ status: "OPEN" })
  )?._id.toHexString() as string;

const intake = (title: string) => ({
  foundAt: new Date().toISOString().slice(0, 10),
  categoryKey: "WALLET_BAG",
  title,
  receivedFrom: "Un passant",
  photoKeys: [] as string[],
  storage: { shelf: "A", box: "3" },
});
const publishing = {
  attributes: { colours: ["brun"], brand: null, marks: "une initiale" },
  questions: [{ prompt: "Quelle initiale ?", answer: "Z" }],
};

async function requested(slug: string, first = 20) {
  const made = await registerOf(kit, slug, first);
  await mongo.db.organisations.raw.updateOne(
    { _id: made.organisation._id },
    {
      $set: {
        verificationStatus: "REQUESTED",
        verificationRequestedAt: new Date(),
        verificationDocuments: [{ key: crypto.randomUUID() }],
      },
    },
  );
  return { ...made, id: made.organisation._id.toHexString() };
}

const revokeOf = (token: string, organisationId: string) =>
  kit.client(token).query(REVIEW_REVOKE_MUTATION, {
    variables: { organisationId, reason: "Fausse pièce" },
  });

const statusOf = async (id: string) =>
  (await mongo.db.organisations.findById(id))?.verificationStatus;

describe("a reported moderator", () => {
  test("does not see the report on their own listing and cannot decide it", async () => {
    const author = await listingsAs(kit, 1);
    const reporter = await listingsAs(kit, 2);
    await grantModerator(author.account.id);
    const other = await moderator(9);
    const listing = await publishFound(author);
    await report(reporter.token, listing._id.toHexString());
    const id = await openReportId();
    const own = await kit.client(author.token).query(REVIEW_REPORTS_QUERY);
    expect(own.errors).toBeUndefined();
    expect(own.data?.reports.totalCount).toBe(0);
    expect(JSON.stringify(own.data)).not.toContain(reporter.viewer.id);
    const seen = await kit.client(other.token).query(REVIEW_REPORTS_QUERY);
    expect(seen.data?.reports.totalCount).toBe(1);
    const decisions = [
      await kit
        .client(author.token)
        .query(REVIEW_DISMISS_MUTATION, { variables: { id } }),
      await kit
        .client(author.token)
        .query(REVIEW_REMOVE_MUTATION, { variables: { reportId: id } }),
    ];
    expect(codes(decisions)).toEqual([
      "moderation.errors.own-report",
      "moderation.errors.own-report",
    ]);
    expect((await mongo.db.reports.findFirst({}))?.status).toBe("OPEN");
  });

  test("an administrator of the reported organisation neither sees nor decides it", async () => {
    const { admin, agent, slug } = await registerOf(kit, "poste-douala", 20);
    await grantModerator(admin.account.id);
    const reporter = await listingsAs(kit, 2);
    const made = await kit.client(agent.token).query(REVIEW_RECEIVE_MUTATION, {
      variables: { slug, input: intake("Sac") },
    });
    const published = await kit
      .client(agent.token)
      .query(REVIEW_PUBLISH_MUTATION, {
        variables: {
          slug,
          id: made.data?.receiveRegisterItem.id as string,
          input: publishing,
        },
      });
    await report(
      reporter.token,
      published.data?.publishRegisterEntry.listingId as string,
    );
    const id = await openReportId();
    const queue = await kit.client(admin.token).query(REVIEW_REPORTS_QUERY);
    expect(queue.data?.reports.totalCount).toBe(0);
    const decisions = [
      await kit
        .client(admin.token)
        .query(REVIEW_DISMISS_MUTATION, { variables: { id } }),
      await kit.client(admin.token).query(REVIEW_SUSPEND_MUTATION, {
        variables: {
          accountId: agent.viewer.id,
          reason: "Arnaque",
          reportId: id,
        },
      }),
    ];
    expect(codes(decisions)).toEqual([
      "moderation.errors.own-report",
      "moderation.errors.own-report",
    ]);
    expect(await mongo.db.suspensions.count({})).toBe(0);
  });
});

describe("the remaining races", () => {
  test("two removals of one report: one wins", async () => {
    const author = await listingsAs(kit, 1);
    const reporter = await listingsAs(kit, 2);
    const listing = await publishFound(author);
    await report(reporter.token, listing._id.toHexString());
    const reportId = await openReportId();
    const [a, b] = [await moderator(8), await moderator(9)];
    const results = await Promise.all(
      [a, b].map((m) =>
        kit
          .client(m.token)
          .query(REVIEW_REMOVE_MUTATION, { variables: { reportId } }),
      ),
    );
    expect(codes(results)).toEqual(["moderation.errors.report-not-open", "ok"]);
    expect((await mongo.db.listings.findById(listing._id))?.status).toBe(
      "REMOVED",
    );
  });

  test("a suspension citing a report against its dismissal: one decision stands", async () => {
    const author = await listingsAs(kit, 1);
    const reporter = await listingsAs(kit, 2);
    const listing = await publishFound(author);
    await report(reporter.token, listing._id.toHexString());
    const id = await openReportId();
    const [a, b] = [await moderator(8), await moderator(9)];
    const results = await Promise.all([
      kit.client(a.token).query(REVIEW_DISMISS_MUTATION, { variables: { id } }),
      kit.client(b.token).query(REVIEW_SUSPEND_MUTATION, {
        variables: {
          accountId: author.viewer.id,
          reason: "Arnaque",
          reportId: id,
        },
      }),
    ]);
    expect(codes(results)).toEqual(["moderation.errors.report-not-open", "ok"]);
    const actioned =
      (await mongo.db.reports.findFirst({}))?.status === "ACTIONED";
    expect(await mongo.db.suspensions.count({ status: "ACTIVE" })).toBe(
      actioned ? 1 : 0,
    );
  });

  test("two rejections, two revocations, a grant against a revocation", async () => {
    const [a, b] = [await moderator(8), await moderator(9)];
    const reject = (m: typeof a, id: string) =>
      kit
        .client(m.token)
        .query(REVIEW_REJECT_MUTATION, { variables: { organisationId: id } });
    const grant = (m: typeof a, id: string) =>
      kit
        .client(m.token)
        .query(REVIEW_GRANT_MUTATION, { variables: { organisationId: id } });
    const first = await requested("poste-douala", 20);
    const rejects = await Promise.all([a, b].map((m) => reject(m, first.id)));
    expect(codes(rejects)).toEqual([
      "ok",
      "organisations.errors.verification-not-requested",
    ]);
    const second = await requested("mairie-kribi", 30);
    await grant(a, second.id);
    const revokes = await Promise.all(
      [a, b].map((m) => revokeOf(m.token, second.id)),
    );
    expect(codes(revokes)).toEqual([
      "ok",
      "organisations.errors.verification-not-verified",
    ]);
    const third = await requested("mairie-limbe", 40);
    const mixed = await Promise.all([
      grant(a, third.id),
      revokeOf(b.token, third.id),
    ]);
    expect(codes([mixed[0]])).toEqual(["ok"]);
    const done = await mongo.db.organisations.findById(third.id);
    expect(done?.verifiedAt === null).toBe(
      done?.verificationStatus !== "VERIFIED",
    );
  });
});

describe("the badge and the register cap", () => {
  test("a grant lifts the publish cap and a revocation reapplies it", async () => {
    const { agent, slug, id } = await requested("poste-douala", 20);
    const mod = await moderator(9);
    const publishOne = async (n: number) => {
      const made = await kit
        .client(agent.token)
        .query(REVIEW_RECEIVE_MUTATION, {
          variables: { slug, input: intake(`Objet ${n}`) },
        });
      return kit.client(agent.token).query(REVIEW_PUBLISH_MUTATION, {
        variables: {
          slug,
          id: made.data?.receiveRegisterItem.id as string,
          input: publishing,
        },
      });
    };
    for (let n = 1; n <= 10; n++) {
      expect((await publishOne(n)).errors).toBeUndefined();
    }
    expect(codeOf(await publishOne(11))).toBe("register.errors.publish-limit");
    await kit
      .client(mod.token)
      .query(REVIEW_GRANT_MUTATION, { variables: { organisationId: id } });
    expect((await publishOne(12)).errors).toBeUndefined();
    await kit.client(mod.token).query(REVIEW_REVOKE_MUTATION, {
      variables: { organisationId: id, reason: "Fausse pièce" },
    });
    expect(await statusOf(id)).toBe("REJECTED");
    expect(codeOf(await publishOne(13))).toBe("register.errors.publish-limit");
  });
});

describe("a failed claim proof", () => {
  test("lowers the claimant's trust through the real claims service", async () => {
    const finder = await listingsAs(kit, 1);
    const claimant = await listingsAs(kit, 2);
    const listingId = await foundCni(kit, finder);
    const before = await mongo.db.trustScores.findOne({
      accountId: claimant.viewer.id,
    });
    expect(before?.failedProofs ?? 0).toBe(0);
    const refused = await kit
      .client(claimant.token)
      .query(REVIEW_CLAIM_MUTATION, {
        variables: {
          input: {
            listingId,
            answers: ["Z"],
            idNumberLast4: "0000",
            selfieKey: await selfieOf(kit, claimant),
          } as never,
        },
      });
    expect(codeOf(refused)).toBe("claims.errors.proof-failed");
    await kit.auth.background.settled();
    const after = await mongo.db.trustScores.findOne({
      accountId: claimant.viewer.id,
    });
    expect(after?.failedProofs).toBe(1);
    expect(after?.score).toBeLessThan(
      before?.score ?? Number.POSITIVE_INFINITY,
    );
  });
});
