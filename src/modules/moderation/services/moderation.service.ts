import type { Access, Viewer } from "@/auth/access";
import type { AccountsService } from "@/modules/accounts";
import type { ListingsService } from "@/modules/listings";
import type { NotifyService } from "@/modules/notifications";
import type { OrganisationVerification } from "@/modules/organisations";
import { invalidInput } from "@/shared/errors";
import { quietly } from "@/shared/quietly";
import {
  accountNotFound,
  ownAccount,
  staffAccount,
} from "../moderation.errors";
import { noteIssues, reasonIssues } from "../moderation.rules";
import type { PageRequest } from "../moderation.utils";
import type { AuditWriter } from "./audit-log.service";
import type { ReportDocument, ReportsService } from "./reports.service";
import type { SuspensionsService } from "./suspensions.service";
import type { TrustEvents } from "./trust.service";

export interface ModerationDeps {
  reports: ReportsService;
  suspensions: SuspensionsService;
  trust: TrustEvents;
  audit: AuditWriter;
  access: Pick<Access, "moderators" | "setModerator" | "isStaff">;
  listings: Pick<ListingsService, "remove">;
  accounts: Pick<
    AccountsService,
    "find" | "setSuspended" | "lookup" | "search"
  >;
  notifier: Pick<NotifyService, "notify">;
  verification: Pick<OrganisationVerification, "grant" | "reject" | "revoke">;
}

// What the moderators and the platform admin do (spec §5.13). Each decision
// is the conditional write that wins a race (a report OPEN to its answer, a
// suspension ACTIVE or LIFTED), then its effect; an effect that fails takes
// the decision back. What follows the decision (the notice, the trust score,
// the audit line) is logged when it fails, never thrown. Who may call is the
// resolver's guard (`requireModerator`, `requirePlatformAdmin`).
export class ModerationService {
  constructor(private readonly deps: ModerationDeps) {}

  // The report is answered without an action.
  async dismiss(moderator: Viewer, reportId: string, note: string | null) {
    const { reports, audit } = this.deps;
    const report = await reports.requireFor(reportId, moderator);
    await reports.decide(report, "DISMISSED", moderator.id, note);
    await audit.record({
      actorId: moderator.id,
      action: "report.dismiss",
      targetType: "report",
      targetId: reportId,
      detail: report.target,
    });
    return reports.require(reportId);
  }

  // The reported listing is removed, the report and the other open ones on it
  // actioned, the author told and penalised. A listing that cannot be removed
  // (gone already) leaves the report open.
  async removeListing(
    moderator: Viewer,
    reportId: string,
    note: string | null,
  ) {
    const { reports, listings } = this.deps;
    const report = await reports.requireFor(reportId, moderator);
    if (report.target !== "LISTING") {
      throw invalidInput([
        { path: "reportId", code: "validation.errors.invalid" },
      ]);
    }
    await reports.decide(report, "ACTIONED", moderator.id, note);
    try {
      await listings.remove(moderator, report.targetId);
    } catch (error) {
      await reports.reopen(report, moderator.id);
      throw error;
    }
    await quietly("moderation close the other reports", () =>
      reports.closeOthers(report, moderator.id, note),
    );
    await this.afterUpheld(moderator, report, "listing.remove");
    return reports.require(reportId);
  }

  // The account is suspended: no guard of the API passes it (janus's
  // `suspendedAt`, mirrored once the suspension is won). With `reportId`, the
  // open report on that account is actioned by it.
  async suspend(
    moderator: Viewer,
    input: { accountId: string; reason: string; reportId?: string | null },
  ) {
    const { reports } = this.deps;
    const issues = reasonIssues("reason", input.reason);
    if (issues.length > 0) throw invalidInput(issues);
    await this.assertSuspendable(moderator, input.accountId);
    const report = input.reportId
      ? await reports.requireFor(input.reportId, moderator)
      : null;
    if (report && report.reportedId !== input.accountId) {
      throw invalidInput([
        { path: "reportId", code: "validation.errors.invalid" },
      ]);
    }
    if (report) {
      await reports.decide(report, "ACTIONED", moderator.id, input.reason);
    }
    try {
      await this.switchOver(moderator, input.accountId, input.reason, true);
    } catch (error) {
      if (report) await reports.reopen(report, moderator.id);
      throw error;
    }
    await this.afterSuspended(moderator, input.accountId, report, input.reason);
  }

  // The account may sign in and act again.
  async restore(
    moderator: Viewer,
    input: { accountId: string; reason: string },
  ) {
    const issues = reasonIssues("reason", input.reason);
    if (issues.length > 0) throw invalidInput(issues);
    if (!(await this.deps.accounts.find(input.accountId))) {
      throw accountNotFound();
    }
    await this.switchOver(moderator, input.accountId, input.reason, false);
    await this.tell(input.accountId);
    await this.deps.audit.record({
      actorId: moderator.id,
      action: "account.restore",
      targetType: "account",
      targetId: input.accountId,
      detail: input.reason.trim(),
    });
  }

  // The platform admin names a moderator, or removes one: idempotent.
  async setModerator(admin: Viewer, accountId: string, on: boolean) {
    const account = await this.deps.accounts.find(accountId);
    if (account === null) throw accountNotFound();
    await this.deps.access.setModerator(account, on);
    await this.deps.audit.record({
      actorId: admin.id,
      action: on ? "moderator.add" : "moderator.remove",
      targetType: "account",
      targetId: accountId,
    });
  }

  // The accounts whose name or phone matches `term`, for a moderator to find
  // who a report or a complaint is about. A blank `term` lists them all.
  accounts(term: string | null | undefined, page: PageRequest) {
    const text = term?.trim() ?? "";
    return this.deps.accounts.search(text === "" ? null : text, page);
  }

  // One account, `account-not-found` for an unknown or erased id.
  async account(id: string) {
    const found = await this.deps.accounts.lookup(id);
    if (found === null) throw accountNotFound();
    return found;
  }

  moderators() {
    return this.deps.access.moderators();
  }

  // The organisation's verification: granted, rejected or revoked, each a
  // conditional write of the organisations module, then audited.
  async decideVerification(
    moderator: Viewer,
    decision: "grant" | "reject" | "revoke",
    organisationId: string,
    reason: string | null,
  ) {
    const issues = decision === "revoke" ? reasonIssues("reason", reason) : [];
    const noteProblems = noteIssues("reason", reason);
    if (issues.length + noteProblems.length > 0) {
      throw invalidInput([...issues, ...noteProblems]);
    }
    await this.deps.verification[decision](moderator, organisationId);
    await this.deps.audit.record({
      actorId: moderator.id,
      action: `organisation.${decision}`,
      targetType: "organisation",
      targetId: organisationId,
      detail: reason?.trim() || null,
    });
  }

  // A moderator is not suspended by a moderator, nor oneself.
  private async assertSuspendable(moderator: Viewer, accountId: string) {
    if (accountId === moderator.id) throw ownAccount();
    const account = await this.deps.accounts.find(accountId);
    if (account === null) throw accountNotFound();
    if (await this.deps.access.isStaff(account)) throw staffAccount();
  }

  // The suspension (or its lifting) won, then janus told; janus failing
  // takes the suspension back.
  private async switchOver(
    moderator: Viewer,
    accountId: string,
    reason: string,
    suspend: boolean,
  ) {
    const { suspensions, accounts } = this.deps;
    if (suspend) {
      await suspensions.suspend(accountId, moderator.id, reason.trim());
    } else {
      await suspensions.restore(accountId, moderator.id);
    }
    try {
      await accounts.setSuspended(accountId, suspend ? new Date() : null);
    } catch (error) {
      await suspensions.revert(accountId, moderator.id, !suspend);
      throw error;
    }
  }

  private async afterSuspended(
    moderator: Viewer,
    accountId: string,
    report: ReportDocument | null,
    reason: string,
  ) {
    await this.tell(accountId);
    await quietly("moderation trust of a suspension", async () => {
      await this.deps.trust.record(accountId, { kind: "suspension" });
      if (report) {
        await this.deps.trust.record(accountId, { kind: "upheld-report" });
      }
    });
    await this.deps.audit.record({
      actorId: moderator.id,
      action: "account.suspend",
      targetType: "account",
      targetId: accountId,
      detail: reason.trim(),
    });
  }

  private async afterUpheld(
    moderator: Viewer,
    report: ReportDocument,
    action: string,
  ) {
    const { reportedId } = report;
    if (reportedId !== null) {
      await this.tell(reportedId);
      await this.deps.trust.record(reportedId, { kind: "upheld-report" });
    }
    await this.deps.audit.record({
      actorId: moderator.id,
      action,
      targetType: report.target.toLowerCase(),
      targetId: report.targetId,
      detail: report._id.toHexString(),
    });
  }

  // The account's notice of a moderator's decision: the words are the kind's,
  // the reason stays with the moderators.
  private tell(accountId: string) {
    return quietly("moderation notice", () =>
      this.deps.notifier.notify(accountId, { kind: "MODERATION" }),
    );
  }
}
