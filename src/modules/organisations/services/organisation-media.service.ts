import type { ObjectId } from "mongodb";
import type { Access, Viewer } from "@/auth/access";
import type { AppMongo } from "@/config/db";
import type { AuditWriter } from "@/modules/moderation";
import { DOCUMENT_KIND } from "../organisations.media";

// The register entry a document is attached to, in any organisation.
export interface DocumentDeposits {
  carrierOfDocument(
    key: string,
  ): Promise<{ _id: ObjectId; organisationId: ObjectId } | undefined>;
}

// The rules of the `/media/organisation-documents` kind, for one request: who
// reads a document. Its uploader until it is attached. Attached to a register
// entry: the agents of the entry's organisation only, never a moderator.
// Attached to a verification request: the administrators of the organisation
// that carries it and the moderators. Nobody else, a visitor least of all.
export class OrganisationMedia {
  constructor(
    private readonly options: {
      viewer: Viewer | null;
      access: Pick<Access, "isOrgAgent" | "isOrgAdmin" | "isModerator">;
      deposits: DocumentDeposits;
      mongo: AppMongo;
      audit: AuditWriter;
    },
  ) {}

  async mayRead(key: string): Promise<boolean> {
    const { viewer, mongo, access } = this.options;
    if (viewer === null || viewer.suspendedAt !== null) return false;
    // Asked first: a deposit's rule is the narrower one.
    const deposit = await this.options.deposits.carrierOfDocument(key);
    if (deposit !== undefined) return this.readsDeposit(viewer, deposit);
    const carrier = await mongo.db.organisations.findFirst({
      "verificationDocuments.key": key,
    });
    if (carrier === undefined) {
      const upload = await mongo.db.listingUploads.findById(key);
      return (
        upload !== undefined &&
        upload.kind === DOCUMENT_KIND &&
        upload.accountId === viewer.id
      );
    }
    const allowed =
      (await access.isOrgAdmin(viewer, carrier._id)) ||
      (await access.isModerator(viewer));
    if (allowed) {
      await this.options.audit.recordRead({
        actorId: viewer.id,
        action: "document.read",
        targetType: "organisation",
        targetId: carrier._id.toHexString(),
      });
    }
    return allowed;
  }

  private async readsDeposit(
    viewer: Viewer,
    entry: { _id: ObjectId; organisationId: ObjectId },
  ) {
    const { access, audit } = this.options;
    if (!(await access.isOrgAgent(viewer, entry.organisationId))) return false;
    await audit.recordRead({
      actorId: viewer.id,
      action: "document.read",
      targetType: "register-entry",
      targetId: entry._id.toHexString(),
    });
    return true;
  }
}
