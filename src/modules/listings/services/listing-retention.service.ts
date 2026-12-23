import type { AppMongo } from "@/config/db";
import type { SafePlacesService } from "@/modules/config";
import type { NotifyService } from "@/modules/notifications";
import type { Now } from "@/shared/dates";
import { fromGeoJson } from "@/shared/geo";
import { quietly } from "@/shared/quietly";
import {
  ENDED_STATUSES,
  ID_UNCLAIMED_DAYS,
  REMINDER_DAYS,
  RETENTION_BATCH,
  UNCLAIMED_PLACES,
  UNCLAIMED_RADIUS_M,
} from "../listings.retention";
import { addDays } from "../listings.utils";
import { closingPhotos, NO_ID_FIELDS } from "../rules";
import type { ListingDocument } from "./listings.service";
import type { PhotosService } from "./photos.service";

export interface ListingRetentionDeps {
  photos: Pick<PhotosService, "discard">;
  claims: { settle(listingId: string): Promise<void> };
  safePlaces: Pick<SafePlacesService, "near">;
  notifier: Pick<NotifyService, "notify">;
  now: Now;
}

// The listings' retention sweeps (spec §7), run by the jobs with the system
// actor. Each is idempotent and each state change one conditional write on the
// state it leaves, so two runs overlapping, or an author extending meanwhile,
// change a listing once. An object is deleted before the write that drops its
// key, and a listing whose objects could not all be deleted keeps its keys for
// the next run.
export class ListingRetention {
  constructor(
    private readonly mongo: AppMongo,
    private readonly deps: ListingRetentionDeps,
  ) {}

  // Tells the author of an open listing that expires within seven days, once
  // (`expiryReminderAt`; an extension clears it). The mark is written first,
  // so a crash loses a reminder rather than sending it twice.
  async remind(): Promise<number> {
    const now = this.deps.now();
    const due = await this.mongo.db.listings.findMany({
      filter: {
        status: "OPEN",
        expiryReminderAt: null,
        expiresAt: { $gt: now, $lte: addDays(now, REMINDER_DAYS) },
      },
      limit: RETENTION_BATCH,
      sort: { expiresAt: 1 },
    });
    let reminded = 0;
    for (const listing of due) {
      const marked = await this.mongo.db.listings.updateMany(
        {
          _id: listing._id,
          status: "OPEN",
          expiryReminderAt: null,
          expiresAt: listing.expiresAt,
        },
        { expiryReminderAt: now },
      );
      if (marked === 0) continue;
      reminded += 1;
      await quietly("expiry notice", () =>
        this.deps.notifier.notify(listing.authorId, {
          kind: "EXPIRY",
          listingId: listing._id.toHexString(),
        }),
      );
    }
    return reminded;
  }

  // An open listing past its expiry becomes `EXPIRED`. The state is written
  // first, conditional on the status and the `expiresAt` read, so an extension
  // made meanwhile wins and nothing of the listing is touched. Only a listing
  // this run expired has its ID photos and fields dropped (a second conditional
  // write, after the objects are deleted); one whose delete failed stays
  // `EXPIRED` with its keys for `purgeEnded` to finish.
  async expire(): Promise<number> {
    const now = this.deps.now();
    const due = await this.mongo.db.listings.findMany({
      filter: { status: "OPEN", expiresAt: { $lte: now } },
      limit: RETENTION_BATCH,
      sort: { expiresAt: 1 },
    });
    let expired = 0;
    for (const listing of due) {
      const changed = await this.mongo.db.listings.updateMany(
        { _id: listing._id, status: "OPEN", expiresAt: listing.expiresAt },
        { status: "EXPIRED", closedAt: now, embedding: null },
      );
      if (changed === 0) continue;
      expired += 1;
      await this.dropData(listing, "EXPIRED");
      await this.deps.claims.settle(listing._id.toHexString());
    }
    return expired;
  }

  // Deletes the objects a closing listing holds, then, only if all are gone,
  // drops their keys and the ID fields, conditional on the status written.
  private async dropData(
    listing: ListingDocument,
    status: ListingDocument["status"],
  ) {
    // Read again after the state write: a photo added meanwhile is counted.
    const fresh = await this.mongo.db.listings.findById(listing._id);
    if (fresh === undefined || fresh === null) return true;
    const { kept, gone } = closingPhotos(fresh);
    const failed = await this.deps.photos.discard(gone, fresh.documentType);
    if (failed > 0) return false;
    await this.mongo.db.listings.updateMany(
      { _id: listing._id, status },
      { photos: kept, ...NO_ID_FIELDS },
    );
    return true;
  }

  // The sweep behind close, expiry and removal: a listing that ended and
  // still holds an ID field, an ID photo or a photo never checked (a crash
  // between the write and the deletes, a bucket that did not answer) has them
  // deleted again. Idempotent: it finds nothing once they are gone.
  async purgeEnded(): Promise<number> {
    const stale = await this.mongo.db.listings.findMany({
      filter: {
        status: { $in: [...ENDED_STATUSES] },
        $or: [
          { idFields: { $ne: null } },
          { idNumberHash: { $ne: null } },
          { idHolderHash: { $ne: null } },
          { idLast4Hash: { $ne: null } },
          { photos: { $elemMatch: { blurredKey: { $ne: null } } } },
          { "photos.status": "PENDING" },
          { documentType: { $ne: null }, "photos.0": { $exists: true } },
        ],
      },
      limit: RETENTION_BATCH,
    });
    let purged = 0;
    for (const listing of stale) {
      if (await this.dropData(listing, listing.status)) purged += 1;
      await this.deps.claims.settle(listing._id.toHexString());
    }
    return purged;
  }

  // A found ID document still open 30 days after it was published flags its
  // finder (or its organisation's agent who published it) with the safe places
  // nearest to it, once.
  async flagUnclaimedIds(): Promise<number> {
    const now = this.deps.now();
    const old = await this.mongo.db.listings.findMany({
      filter: {
        kind: "FOUND",
        status: "OPEN",
        documentType: { $ne: null },
        unclaimedId: null,
        publishedAt: { $lte: addDays(now, -ID_UNCLAIMED_DAYS) },
      },
      limit: RETENTION_BATCH,
      sort: { publishedAt: 1 },
    });
    let flagged = 0;
    for (const listing of old) {
      const places = await this.placesNear(listing);
      const changed = await this.mongo.db.listings.updateMany(
        { _id: listing._id, status: "OPEN", unclaimedId: null },
        {
          unclaimedId: {
            flaggedAt: now,
            safePlaceIds: places.map(({ place }) => place._id),
          },
        },
      );
      if (changed === 0) continue;
      flagged += 1;
      await quietly("unclaimed id notice", () =>
        this.deps.notifier.notify(listing.authorId, {
          kind: "ID_UNCLAIMED",
          listingId: listing._id.toHexString(),
        }),
      );
    }
    return flagged;
  }

  private placesNear(listing: ListingDocument) {
    return this.deps.safePlaces.near(
      fromGeoJson(listing.geo ?? listing.place.point),
      {
        radiusM: UNCLAIMED_RADIUS_M,
        first: UNCLAIMED_PLACES,
        countryCode: listing.countryCode,
      },
    );
  }
}
