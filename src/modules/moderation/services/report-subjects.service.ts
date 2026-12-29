import { pictureVersionOf } from "@softistx/alxia-clavix/picture";
import type { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import { type ListingDocument, publicPhotoKeys } from "@/modules/listings";
import type { OrganisationDocument } from "@/modules/organisations";
import { maskPhone } from "@/shared/phone";
import { isObjectIdText } from "../moderation.utils";
import type { AuditWriter } from "./audit-log.service";
import type { ReportDocument } from "./reports.service";

// A report as `report` hands it to the resolvers: `openedBy` is the moderator
// the guard let read it, and only such a report answers its `subject`.
export type ReportView = ReportDocument & { openedBy?: string };

export interface ReportSubjectsDeps {
  listings: { find(id: string): Promise<ListingDocument | undefined> };
  messages: {
    messageById(
      id: string,
    ):
      | Promise<
          | { text: string; createdAt: Date; conversationId: ObjectId }
          | undefined
        >
      | undefined;
  };
  accounts: { lookup(id: string): Promise<Viewer | null> };
  organisations: {
    find(id: ObjectId): Promise<OrganisationDocument | undefined>;
  };
  identity: {
    of(id: string): Promise<{ name: string | null; pictureUrl: string | null }>;
  };
  trust: { scoreOf(id: string): Promise<number> };
  countries: { dialCodeOf(phone: string): string | null };
  audit: Pick<AuditWriter, "recordRead">;
}

// What a report names, as much of it as a moderator needs to decide: read one
// report at a time, so a list never reads private messages in bulk. Who may
// ask is the guard's and `ReportsService.requireFor`'s, before any call here.
export class ReportSubjectsService {
  constructor(private readonly deps: ReportSubjectsDeps) {}

  // Null when the target no longer exists.
  of(report: ReportDocument, moderator: string) {
    switch (report.target) {
      case "LISTING":
        return this.listing(report.targetId);
      case "MESSAGE":
        return this.message(report.targetId, moderator);
      case "ACCOUNT":
        return this.account(report.targetId);
      case "ORGANISATION":
        return this.organisation(report);
    }
  }

  // A removed listing is read too: it is what the report was about.
  private async listing(id: string) {
    const found = isObjectIdText(id)
      ? await this.deps.listings.find(id)
      : undefined;
    if (found === undefined) return null;
    return {
      __typename: "ReportedListing" as const,
      id,
      title: found.documentType === null ? found.title : null,
      ...publicPhotoKeys(found),
      status: found.status,
    };
  }

  // A private message: its text leaves only once the read is in the audit log.
  private async message(id: string, moderator: string) {
    const found = await this.deps.messages.messageById(id);
    if (found === undefined) return null;
    await this.deps.audit.recordRead({
      actorId: moderator,
      action: "message.read",
      targetType: "message",
      targetId: id,
    });
    return {
      __typename: "ReportedMessage" as const,
      text: found.text,
      sentAt: found.createdAt,
      conversationId: found.conversationId.toHexString(),
    };
  }

  private async account(id: string) {
    const found = await this.deps.accounts.lookup(id);
    if (found === null) return null;
    const [identity, trustScore] = await Promise.all([
      this.deps.identity.of(id),
      this.deps.trust.scoreOf(id),
    ]);
    return {
      __typename: "ReportedAccount" as const,
      id,
      displayName: identity.name,
      pictureVersion: pictureVersionOf(identity.pictureUrl),
      phone:
        found.phone === null
          ? null
          : maskPhone(found.phone, this.deps.countries),
      trustScore,
      suspendedAt: found.suspendedAt,
    };
  }

  private async organisation({ orgId }: ReportDocument) {
    const found =
      orgId === null ? undefined : await this.deps.organisations.find(orgId);
    if (found === undefined) return null;
    return {
      __typename: "ReportedOrganisation" as const,
      name: found.name,
      slug: found.slug,
      verificationStatus: found.verificationStatus,
    };
  }
}
