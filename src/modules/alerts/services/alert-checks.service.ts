import { ObjectId } from "mongodb";
import type { AppMongo } from "@/config/db";
import type { ListingDocument } from "@/modules/listings";
import type { NotifyService } from "@/modules/notifications";
import { matchOf } from "@/modules/search";
import type { Now } from "@/shared/dates";
import { documentAlertFits } from "../alerts.rules";
import type { AlertDocument } from "./alerts.service";

export interface AlertChecksDeps {
  notifier: Pick<NotifyService, "notify">;
  now: Now;
}

// The most search alerts one listing is checked against; a bigger crowd is
// cut (nothing in v1's volume gets near it).
const SCAN = 500;
const DUPLICATE_KEY = 11000;

// The saved alerts checked in the matching job (spec §5.8, §6): an open
// listing is tested against the alerts it may satisfy, and each account that
// has one is told once, with a `MATCH` notice on the listing itself (a public
// one: the notice shows an alert hit nothing public). A document alert is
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
    const told = new Set<string>();
    for (const alert of alerts) {
      if (await this.record(alert._id, listing._id)) told.add(alert.ownerId);
    }
    for (const owner of told) {
      await this.deps.notifier.notify(owner, {
        kind: "MATCH",
        listingId: listing._id.toHexString(),
      });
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
    });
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
    });
    return alerts.filter((alert) => documentAlertFits(alert, listing));
  }

  // Records that the alert was told about the listing; false when it was.
  private async record(alertId: ObjectId, listingId: ObjectId) {
    const now = this.deps.now();
    try {
      await this.mongo.db.alertHits.raw.insertOne({
        _id: new ObjectId(),
        alertId,
        listingId,
        createdAt: now,
        updatedAt: now,
      });
      return true;
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === DUPLICATE_KEY
      ) {
        return false;
      }
      throw error;
    }
  }
}
