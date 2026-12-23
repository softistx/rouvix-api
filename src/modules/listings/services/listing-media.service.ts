import type { MediaUploaded } from "@softistx/alxia-media";
import type { ObjectId } from "mongodb";
import type { Access, Viewer } from "@/auth/access";
import { editsOwned } from "@/auth/guards";
import type { AppMongo } from "@/config/db";
import type { AuditWriter, ReportEvidenceService } from "@/modules/moderation";
import type { Now } from "@/shared/dates";
import { PUBLIC_STATUSES } from "../listings.utils";
import type { ListingDocument } from "./listings.service";

export const UPLOADS_PER_HOUR = 30;

// The register entries that hold a photo, in any organisation.
export interface PhotoCarriers {
  carriersOfPhoto(key: string): Promise<
    ReadonlyArray<{
      _id: ObjectId;
      organisationId: ObjectId;
      categoryKey: string;
    }>
  >;
}

// The rules of the `/media/listing-photos` kind, for one request: who writes,
// who reads which key, and the record an upload leaves.
export class ListingMedia {
  constructor(
    private readonly options: {
      viewer: Viewer | null;
      access: Access;
      mongo: AppMongo;
      now: Now;
      audit: AuditWriter;
      // What a report opens to a moderator.
      evidence: Pick<ReportEvidenceService, "mayOpenListing">;
      // The register's entries, for a photo no listing carries.
      carriers: PhotoCarriers;
    },
  ) {}

  // A signed-in, unsuspended account uploads, thirty photos an hour at most
  // (a budget per account until the Throttle port exists).
  async mayWrite(): Promise<boolean | { code: string; status: number }> {
    const { viewer, mongo, now } = this.options;
    if (viewer === null) return { code: "unauthenticated", status: 401 };
    if (viewer.suspendedAt !== null) return false;
    const since = new Date(now().getTime() - 3_600_000);
    const recent = await mongo.db.listingUploads.count({
      accountId: viewer.id,
      createdAt: { $gte: since },
    });
    return recent < UPLOADS_PER_HOUR
      ? true
      : { code: "too_many_uploads", status: 429 };
  }

  // The answer to a read: the author and the organisation's agents read every
  // photo of the listing and their own uploads, and the agents the photos of
  // their register's entries; anybody else reads a photo
  // that is ready, of a public listing that is not a document's, and that the
  // OCR found nothing of an ID in (no blurred copy stands for it). A moderator
  // with a report on the listing reads such a photo whatever its status.
  async mayRead(key: string): Promise<boolean> {
    const { viewer, mongo } = this.options;
    if (viewer?.suspendedAt) return false;
    const listing = await mongo.db.listings.findFirst({ "photos.key": key });
    if (listing === undefined) return this.readsUnlisted(key);
    if (viewer !== null && (await editsOwned(this.options, viewer, listing))) {
      if (listing.documentType !== null) {
        await this.options.audit.recordRead({
          actorId: viewer.id,
          action: "id-photo.read",
          targetType: "listing",
          targetId: listing._id.toHexString(),
        });
      }
      return true;
    }
    const photo = listing.photos.find((one) => one.key === key);
    // A pending photo may be an ID not yet read, an ID or ID-like one is its
    // blurred copy's alone.
    if (
      photo?.status !== "READY" ||
      photo.blurredKey !== null ||
      listing.documentType !== null
    ) {
      return false;
    }
    return (
      PUBLIC_STATUSES.includes(listing.status) || this.readsAsEvidence(listing)
    );
  }

  // A photo no listing carries: its uploader's, and the agents' of the
  // organisation whose register entry holds it. A colleague's read of a
  // document category's photo is audited like an ID photo's.
  private async readsUnlisted(key: string) {
    const { viewer, mongo, access, carriers, audit } = this.options;
    if (viewer === null) return false;
    const upload = await mongo.db.listingUploads.findById(key);
    if (upload?.accountId === viewer.id) return true;
    for (const entry of await carriers.carriersOfPhoto(key)) {
      if (!(await access.isOrgAgent(viewer, entry.organisationId))) continue;
      const category = await mongo.db.categories.findById(entry.categoryKey);
      if (category?.isDocument) {
        await audit.recordRead({
          actorId: viewer.id,
          action: "id-photo.read",
          targetType: "register-entry",
          targetId: entry._id.toHexString(),
        });
      }
      return true;
    }
    return false;
  }

  // The answer to a read of a blurred copy: the listing's editors, anybody
  // once the listing is public and the photo processed, and a moderator with a
  // report on the listing.
  async mayReadBlurred(key: string): Promise<boolean> {
    const { viewer, mongo } = this.options;
    if (viewer?.suspendedAt) return false;
    const listing = await mongo.db.listings.findFirst({
      "photos.blurredKey": key,
    });
    if (listing === undefined) return false;
    if (viewer !== null && (await editsOwned(this.options, viewer, listing))) {
      return true;
    }
    const photo = listing.photos.find((one) => one.blurredKey === key);
    if (photo?.status !== "READY") return false;
    return (
      PUBLIC_STATUSES.includes(listing.status) || this.readsAsEvidence(listing)
    );
  }

  // A moderator's read of a photo that is not public, through a report: true
  // only once its audit line is written (`recordRead` fails closed).
  private async readsAsEvidence(listing: ListingDocument) {
    const { viewer, evidence, audit } = this.options;
    if (viewer === null) return false;
    const id = listing._id.toHexString();
    if (!(await evidence.mayOpenListing(id, viewer))) return false;
    await audit.recordRead({
      actorId: viewer.id,
      action: "listing-photo.read",
      targetType: "listing",
      targetId: id,
    });
    return true;
  }

  // Records who uploaded the key, so a listing may carry it.
  async recordUpload(uploaded: MediaUploaded): Promise<void> {
    const { viewer, mongo } = this.options;
    if (viewer === null) return;
    await mongo.as(viewer.id).db.listingUploads.create({
      _id: uploaded.key,
      accountId: viewer.id,
      kind: uploaded.kind,
      contentType: uploaded.contentType,
      size: uploaded.size,
    });
  }
}
