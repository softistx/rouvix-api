import type { ReadDocumentOf } from "@softistx/mongo";
import { ObjectId } from "mongodb";
import type { Access, Viewer } from "@/auth/access";
import { editsOwned } from "@/auth/guards";
import type { AppMongo } from "@/config/db";
import type { Now } from "@/shared/dates";
import { isDuplicate } from "@/shared/duplicate-key";
import { invalidInput } from "@/shared/errors";
import { toConnection } from "@/shared/pagination";
import type { ReportStatus, ReportTarget, reports } from "../models";
import {
  ownTarget,
  reportNotFound,
  reportNotOpen,
  targetNotFound,
} from "../moderation.errors";
import { noteIssues, reasonIssues } from "../moderation.rules";
import { isObjectIdText, type PageRequest } from "../moderation.utils";

export type ReportDocument = ReadDocumentOf<typeof reports>;

// What a report is made of before it is stored.
export interface NewReport {
  target: ReportTarget;
  targetId: string;
  reason: string;
  reporterId: string | null;
  reportedId: string | null;
  auto: boolean;
  conversationId?: ObjectId | null;
}

export interface ReportsDeps {
  access: Pick<Access, "isOrgAgent">;
  // What a report may name, asked of the modules that own it: a public
  // listing's author and organisation, whether an account or an organisation
  // exists.
  targets: {
    listing(
      id: string,
    ): Promise<{ authorId: string; orgId: ObjectId | null } | undefined>;
    account(id: string): Promise<boolean>;
    organisation(id: string): Promise<boolean>;
  };
  now: Now;
}

// The reports to the moderators (spec §5.13), one store for every target:
// the generic `report`, the chat's message reports and the rules' own. A state
// change is one conditional write on `status: OPEN`, so two moderators at
// once give one winner. Who may decide is the guard's, asked before any call
// here that decides.
export class ReportsService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly deps: ReportsDeps,
  ) {}

  find(id: string) {
    return isObjectIdText(id)
      ? this.mongo.db.reports.findById(id)
      : Promise.resolve(undefined);
  }

  async require(id: string) {
    const report = await this.find(id);
    if (report === undefined) throw reportNotFound();
    return report;
  }

  // Stores a report; false when one is already there (one open report per
  // reporter and target, one automatic report per target: a second is the
  // first, whatever the races).
  async record(report: NewReport) {
    const now = this.deps.now();
    try {
      await this.mongo.db.reports.raw.insertOne({
        _id: new ObjectId(),
        target: report.target,
        targetId: report.targetId,
        reason: report.reason,
        reporterId: report.reporterId,
        reportedId: report.reportedId,
        auto: report.auto,
        conversationId: report.conversationId ?? null,
        status: "OPEN",
        handledBy: null,
        handledAt: null,
        note: null,
        createdAt: now,
        updatedAt: now,
      });
      return true;
    } catch (error) {
      if (isDuplicate(error)) return false;
      throw error;
    }
  }

  // An account reports a listing, an account or an organisation (a message is
  // reported through its conversation). The target must exist and not be the
  // reporter's own; what is wrong with it is the reason.
  async file(
    viewer: Viewer,
    input: { target: ReportTarget; targetId: string; reason: string },
  ) {
    const issues = reasonIssues("reason", input.reason);
    if (input.target === "MESSAGE") {
      issues.push({ path: "target", code: "validation.errors.invalid" });
    }
    if (issues.length > 0) throw invalidInput(issues);
    const reportedId = await this.reportedOf(viewer, input);
    await this.record({
      target: input.target,
      targetId: input.targetId,
      reason: input.reason.trim(),
      reporterId: viewer.id,
      reportedId,
      auto: false,
    });
  }

  // The open reports (or those in `status`), oldest first for a queue that is
  // worked from the top, newest first once handled.
  async queue(status: ReportStatus, page: PageRequest) {
    const filter = { status };
    const [items, total] = await Promise.all([
      this.mongo.db.reports.paginateByCursor({
        filter,
        limit: page.first,
        after: page.after ?? null,
        orderBy: "createdAt",
        direction: status === "OPEN" ? "asc" : "desc",
      }),
      this.mongo.db.reports.count(filter),
    ]);
    return toConnection(page.after, items, total);
  }

  // The one conditional write OPEN to `status`, by `moderator`; the report as
  // it was, or `report-not-open` for a report somebody decided first.
  async decide(
    report: ReportDocument,
    status: "ACTIONED" | "DISMISSED",
    moderator: string,
    note: string | null | undefined,
  ) {
    const issues = noteIssues("note", note);
    if (issues.length > 0) throw invalidInput(issues);
    const now = this.deps.now();
    const { modifiedCount } = await this.mongo.db.reports.raw.updateOne(
      { _id: report._id, status: "OPEN" },
      {
        $set: {
          status,
          handledBy: moderator,
          handledAt: now,
          note: note?.trim() || null,
          updatedAt: now,
        },
      },
    );
    if (modifiedCount === 0) {
      throw reportNotOpen(
        (await this.find(report._id.toHexString()))?.status ?? "GONE",
      );
    }
  }

  // Takes a decision back (the action it was for failed): OPEN again, only if
  // `moderator` still holds it.
  async reopen(report: ReportDocument, moderator: string) {
    await this.mongo.db.reports.raw.updateOne(
      { _id: report._id, status: { $ne: "OPEN" }, handledBy: moderator },
      {
        $set: {
          status: "OPEN",
          handledBy: null,
          handledAt: null,
          note: null,
          updatedAt: this.deps.now(),
        },
      },
    );
  }

  // The other open reports on the same target are answered by the same
  // action: actioned with the same note. Returns how many.
  async closeOthers(
    report: ReportDocument,
    moderator: string,
    note: string | null | undefined,
  ) {
    const now = this.deps.now();
    const { modifiedCount } = await this.mongo.db.reports.raw.updateMany(
      { target: report.target, targetId: report.targetId, status: "OPEN" },
      {
        $set: {
          status: "ACTIONED",
          handledBy: moderator,
          handledAt: now,
          note: note?.trim() || null,
          updatedAt: now,
        },
      },
    );
    return modifiedCount;
  }

  // The account behind the target; refuses a missing target (one answer) and
  // the reporter's own.
  private async reportedOf(
    viewer: Viewer,
    input: { target: ReportTarget; targetId: string },
  ) {
    const { targets } = this.deps;
    const { target, targetId } = input;
    if (target === "ACCOUNT") {
      if (!(await targets.account(targetId))) throw targetNotFound();
      if (targetId === viewer.id) throw ownTarget();
      return targetId;
    }
    if (!isObjectIdText(targetId)) throw targetNotFound();
    if (target === "ORGANISATION") {
      if (!(await targets.organisation(targetId))) throw targetNotFound();
      const own = await this.deps.access.isOrgAgent(
        viewer,
        new ObjectId(targetId),
      );
      if (own) throw ownTarget();
      return null;
    }
    const listing = await targets.listing(targetId);
    if (listing === undefined) throw targetNotFound();
    if (await editsOwned(this.deps, viewer, listing)) throw ownTarget();
    return listing.authorId;
  }
}
