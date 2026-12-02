import { ObjectId } from "mongodb";
import type { AppMongo } from "@/config/db";
import type { ListingDocument } from "@/modules/listings";
import type { NotifyService } from "@/modules/notifications";
import { matchOf } from "@/modules/search";
import type { Now } from "@/shared/dates";
import { isDuplicate } from "@/shared/duplicate-key";
import { messageOf } from "@/shared/errors";
import { documentAlertFits } from "../alerts.rules";
import type { AlertDocument } from "./alerts.service";

export interface AlertChecksDeps {
  notifier: Pick<NotifyService, "notify">;
  now: Now;
}

// The most alerts of each kind one listing is checked against; a bigger crowd
// is cut, newest first (the scans are sorted by `createdAt` descending;
// nothing in v1's volume gets near it), and the cut is logged.
const SCAN = 500;

// The saved alerts checked in the matching job (spec §5.8, §6): an open
// listing is tested against the alerts it may satisfy, and each account that
// has one is told once, with an `ALERT` notice on the listing itself (a public
// one: the notice shows an alert hit nothing public). A hit is recorded
// untold (`notifiedAt` null), its owner told, then the hit marked: a failed
// notice leaves it for the next run, and one owner's failure skips no other. A document alert is
// compared on the hashes of the found document, never on its text; a search
// alert runs the public search's own filter, so it sees what a visitor sees.
export class AlertChecksService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly deps: AlertChecksDeps,
  ) {}

  async check(listing: ListingDocument): Promise<void> {
    const alerts = [
      ...(await this.searchAlerts(listing)),
      ...(await this.documentAlerts(listing)),
    ];
    const toTell = new Map<string, ObjectId[]>();
    for (const alert of alerts) {
      if (!(await this.record(alert._id, listing._id))) continue;
      toTell.set(alert.ownerId, [
        ...(toTell.get(alert.ownerId) ?? []),
        alert._id,
      ]);
    }
    for (const [owner, alertIds] of toTell) {
      try {
        await this.deps.notifier.notify(owner, {
          kind: "ALERT",
          listingId: listing._id.toHexString(),
        });
        await this.markTold(alertIds, listing._id);
      } catch (error) {
        console.error(
          `rouvix-api: listing ${listing._id.toHexString()} alert not told: ${messageOf(error)}`,
        );
      }
    }
  }

  private async searchAlerts(listing: ListingDocument) {
    const alerts = await this.mongo.db.savedAlerts.findMany({
      filter: {
        kind: "SEARCH",
        ownerId: { $ne: listing.authorId },
        $and: [
          { $or: [{ "filter.kind": null }, { "filter.kind": listing.kind }] },
          {
            $or: [
              { "filter.categoryKey": null },
              { "filter.categoryKey": listing.categoryKey },
            ],
          },
        ],
      },
      limit: SCAN,
      sort: { createdAt: -1 },
    });
    this.warnIfCut(alerts.length, listing);
    const now = this.deps.now();
    const fits: AlertDocument[] = [];
    for (const alert of alerts) {
      if (alert.filter === null) continue;
      const count = await this.mongo.db.listings.raw.countDocuments({
        _id: listing._id,
        ...matchOf(alert.filter, now),
      });
      if (count === 1) fits.push(alert);
    }
    return fits;
  }

  private async documentAlerts(listing: ListingDocument) {
    if (listing.kind !== "FOUND" || listing.documentType === null) return [];
    const alerts = await this.mongo.db.savedAlerts.findMany({
      filter: {
        kind: "MY_DOCUMENT",
        ownerId: { $ne: listing.authorId },
        countryCode: listing.countryCode,
        documentType: listing.documentType,
      },
      limit: SCAN,
      sort: { createdAt: -1 },
    });
    this.warnIfCut(alerts.length, listing);
    return alerts.filter((alert) => documentAlertFits(alert, listing));
  }

  private warnIfCut(count: number, listing: ListingDocument) {
    if (count >= SCAN) {
      console.error(
        `rouvix-api: listing ${listing._id.toHexString()}: alert scan cut at ${SCAN}`,
      );
    }
  }

  // Records the hit untold; true when the alert still has to be told (a new
  // hit, or one an earlier run recorded and never marked); false when told.
  private async record(alertId: ObjectId, listingId: ObjectId) {
    const now = this.deps.now();
    try {
      await this.mongo.db.alertHits.raw.insertOne({
        _id: new ObjectId(),
        alertId,
        listingId,
        notifiedAt: null,
        createdAt: now,
        updatedAt: now,
      });
      return true;
    } catch (error) {
      if (!isDuplicate(error)) throw error;
      const hit = await this.mongo.db.alertHits.raw.findOne({
        alertId,
        listingId,
      });
      return hit?.notifiedAt == null;
    }
  }

  private async markTold(alertIds: ObjectId[], listingId: ObjectId) {
    const now = this.deps.now();
    await this.mongo.db.alertHits.raw.updateMany(
      { alertId: { $in: alertIds }, listingId },
      { $set: { notifiedAt: now, updatedAt: now } },
    );
  }
}
