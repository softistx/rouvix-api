import type { Resolvers } from "@/generated/graphql/resolvers";
import {
  adminOnlyServices,
  fileReport,
  moderatorServices,
  reporterServices,
} from "./support";

// Every operation calls its guard first: the signed-in reporter (counted
// against the daily budget), a moderator, or the platform admin. Nothing a
// reported person can read returns a `Report`: only the moderators' own
// queries do, so a reporter's identity stays with them.
export const moderationResolvers: Resolvers = {
  Query: {
    reports: async (_, { status, target, first, after }, ctx) => {
      const { viewer, reports } = await moderatorServices(ctx);
      return reports.queue(status ?? "OPEN", { first, after }, viewer, target);
    },
    report: async (_, { id }, ctx) => {
      const { viewer, reports } = await moderatorServices(ctx);
      return { ...(await reports.requireFor(id, viewer)), openedBy: viewer.id };
    },
    verificationRequests: async (_, { first, after }, ctx) => {
      const { verification } = await moderatorServices(ctx);
      return verification.queue({ first, after });
    },
    auditLog: async (_, { first, after, ...filter }, ctx) => {
      const { audit } = await moderatorServices(ctx);
      return audit.list({ first, after }, filter);
    },
    moderationAccounts: async (_, { search, first, after }, ctx) => {
      const { moderationAccounts } = await moderatorServices(ctx);
      return moderationAccounts.accounts(search, { first, after });
    },
    moderationAccount: async (_, { id }, ctx) => {
      const { moderationAccounts } = await moderatorServices(ctx);
      return moderationAccounts.account(id);
    },
    moderators: async (_, __, ctx) => {
      const { moderationAccounts } = await adminOnlyServices(ctx);
      return (await moderationAccounts.moderators()).map((id) => ({ id }));
    },
  },
  Mutation: {
    report: async (_, { target, targetId, reason }, ctx) => {
      const { viewer } = await reporterServices(ctx);
      await fileReport(ctx, viewer, { target, targetId, reason });
      return true;
    },
    dismissReport: async (_, { id, note }, ctx) => {
      const { viewer, moderation } = await moderatorServices(ctx);
      return moderation.dismiss(viewer, id, note ?? null);
    },
    removeReportedListing: async (_, { reportId, note }, ctx) => {
      const { viewer, moderation } = await moderatorServices(ctx);
      return moderation.removeListing(viewer, reportId, note ?? null);
    },
    suspendAccount: async (_, { accountId, reason, reportId }, ctx) => {
      const { viewer, moderation } = await moderatorServices(ctx);
      await moderation.suspend(viewer, {
        accountId,
        reason,
        reportId: reportId ?? null,
      });
      return true;
    },
    restoreAccount: async (_, { accountId, reason }, ctx) => {
      const { viewer, moderation } = await moderatorServices(ctx);
      await moderation.restore(viewer, { accountId, reason });
      return true;
    },
    grantVerification: async (_, { organisationId }, ctx) => {
      const { viewer, moderation } = await moderatorServices(ctx);
      await moderation.decideVerification(
        viewer,
        "grant",
        organisationId,
        null,
      );
      return true;
    },
    rejectVerification: async (_, { organisationId, reason }, ctx) => {
      const { viewer, moderation } = await moderatorServices(ctx);
      await moderation.decideVerification(
        viewer,
        "reject",
        organisationId,
        reason ?? null,
      );
      return true;
    },
    revokeVerification: async (_, { organisationId, reason }, ctx) => {
      const { viewer, moderation } = await moderatorServices(ctx);
      await moderation.decideVerification(
        viewer,
        "revoke",
        organisationId,
        reason,
      );
      return true;
    },
    addModerator: async (_, { accountId }, ctx) => {
      const { viewer, moderation } = await adminOnlyServices(ctx);
      await moderation.setModerator(viewer, accountId, true);
      return true;
    },
    removeModerator: async (_, { accountId }, ctx) => {
      const { viewer, moderation } = await adminOnlyServices(ctx);
      await moderation.setModerator(viewer, accountId, false);
      return true;
    },
  },
  Moderator: {
    // Reached through `moderators`, whose guard (the platform admin) has run.
    account: (moderator, _, ctx) =>
      ctx.services.moderationAccounts.account(moderator.id),
  },
  Report: {
    id: (report) => report._id.toHexString(),
    note: (report) => report.note,
    // Only `report`'s own answer, past its guard, carries `openedBy`.
    subject: (report, _, ctx) =>
      report.openedBy
        ? ctx.services.reportSubjects.of(report, report.openedBy)
        : null,
  },
  VerificationRequest: {
    id: (organisation) => organisation._id.toHexString(),
    requestedAt: (organisation) => organisation.verificationRequestedAt,
    documentKeys: (organisation) =>
      organisation.verificationDocuments.map((one) => one.key),
  },
  AuditEntry: {
    id: (entry) => entry._id.toHexString(),
  },
};
