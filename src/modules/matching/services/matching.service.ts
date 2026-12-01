import type { ObjectId } from "mongodb";
import type { AppMongo } from "@/config/db";
import type { ListingDocument, ListingsService } from "@/modules/listings";
import type { NotifyService } from "@/modules/notifications";
import { DAY_MS } from "@/shared/dates";
import { messageOf } from "@/shared/errors";
import { DATE_SLACK_DAYS, PLACE_MARGIN_M, scoreOf } from "../matching.rules";
import { candidateFilter } from "../matching.utils";
import type { MatchesService } from "./matches.service";
import type { MatchingSettingsService } from "./matching-settings.service";

export interface MatchingDeps {
  listings: Pick<ListingsService, "find">;
  settings: Pick<MatchingSettingsService, "current">;
  matches: Pick<MatchesService, "create" | "untold" | "markTold">;
  notifier: Pick<NotifyService, "notify">;
  // The saved alerts a published listing may satisfy (src/modules/alerts): run
  // in the same job, after the matches.
  alerts: { check(listing: ListingDocument): Promise<void> };
}

// The most candidates one run compares; a bigger crowd is cut, newest first
// (the scan is sorted by `createdAt` descending; nothing in v1's volume gets
// near it), and the cut is logged once per run.
const SCAN = 1_000;
// What the stored, blurred point may differ from the exact one by (about 220 m
// snapped, 110 m shown): room added to a loss area before the exact check.
const BLUR_M = 500;

// The matching job (spec §6), run in the background after a listing is
// published or edited, once its photos and its embedding are settled. An open
// listing is scored against the open listings of the other kind that fit; a
// pair past the threshold (or one document) becomes a match and both authors are
// told, each of their own listing, never of the other's. Idempotent: a pair is
// recorded once (`notifiedAt` null), told, then marked told; a run that stopped
// before the mark leaves the pair for the next run to tell. A failure on one
// candidate or one author skips nobody else: it is logged, and the saved
// alerts' check runs on its own. It never throws at its caller.
export class MatchingService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly deps: MatchingDeps,
  ) {}

  async run(listingId: string): Promise<void> {
    let listing: ListingDocument | undefined;
    try {
      listing = await this.deps.listings.find(listingId);
    } catch (error) {
      this.fail(listingId, "not loaded", error);
      return;
    }
    if (listing?.status !== "OPEN") return;
    try {
      await this.match(listing);
    } catch (error) {
      this.fail(listingId, "not matched", error);
    }
    try {
      await this.deps.alerts.check(listing);
    } catch (error) {
      this.fail(listingId, "alerts not checked", error);
    }
  }

  private fail(listingId: string, what: string, error: unknown) {
    console.error(
      `rouvix-api: listing ${listingId} ${what}: ${messageOf(error)}`,
    );
  }

  private async match(listing: ListingDocument) {
    const tuning = await this.deps.settings.current();
    const candidates = await this.mongo.db.listings.findMany({
      filter: candidateFilter(listing, {
        slackMs: DATE_SLACK_DAYS * DAY_MS,
        marginM: PLACE_MARGIN_M,
        blurM: BLUR_M,
      }),
      limit: SCAN,
      sort: { createdAt: -1 },
    });
    if (candidates.length >= SCAN) {
      console.error(
        `rouvix-api: listing ${listing._id.toHexString()}: matching scan cut at ${SCAN} candidates`,
      );
    }
    for (const other of candidates) {
      const [lost, found] =
        listing.kind === "LOST" ? [listing, other] : [other, listing];
      const scored = scoreOf(lost, found, tuning.weights);
      if (scored === null || scored.score < tuning.threshold) continue;
      try {
        await this.deps.matches.create(lost._id, found._id, scored);
      } catch (error) {
        this.fail(other._id.toHexString(), "pair not recorded", error);
      }
    }
    await this.tellUntold(listing);
  }

  // Tells the authors of every pair of the listing not told yet: the ones this
  // run recorded, and the ones an earlier run recorded and never finished.
  // Each pair on its own: one that fails stays untold for the next run.
  private async tellUntold(listing: ListingDocument) {
    for (const match of await this.deps.matches.untold(listing._id)) {
      try {
        await this.tell(match.lostId, match.foundId);
        await this.deps.matches.markTold(match._id);
      } catch (error) {
        this.fail(listing._id.toHexString(), "pair not told", error);
      }
    }
  }

  // Each author is told of their own listing: the notice holds that id and
  // the kind, nothing of the other side. Both are tried; the first failure is
  // thrown after, so the pair stays untold and the author already told is
  // told once more on the rerun (a notice is at-least-once).
  private async tell(lostId: ObjectId, foundId: ObjectId) {
    const sides = await Promise.all(
      [lostId, foundId].map((id) => this.deps.listings.find(id.toHexString())),
    );
    const results = await Promise.allSettled(
      sides.flatMap((own) =>
        own
          ? [
              this.deps.notifier.notify(own.authorId, {
                kind: "MATCH",
                listingId: own._id.toHexString(),
              }),
            ]
          : [],
      ),
    );
    const failed = results.find((result) => result.status === "rejected");
    if (failed) throw failed.reason;
  }
}
