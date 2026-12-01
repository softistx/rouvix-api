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
  matches: Pick<MatchesService, "create">;
  notifier: Pick<NotifyService, "notify">;
  // The saved alerts a published listing may satisfy (src/modules/alerts): run
  // in the same job, after the matches.
  alerts: { check(listing: ListingDocument): Promise<void> };
}

// The most candidates one run compares; a bigger crowd is cut, newest first
// (nothing in v1's volume gets near it).
const SCAN = 1_000;
// What the stored, blurred point may differ from the exact one by (about 220 m
// snapped, 110 m shown): room added to a loss area before the exact check.
const BLUR_M = 500;

// The matching job (spec §6), run in the background after a listing is
// published or edited, once its photos and its embedding are settled. An open
// listing is scored against the open listings of the other kind that fit; a
// pair past the threshold (or one document) becomes a match and both authors are
// told, each of their own listing, never of the other's. Idempotent: a pair is
// recorded once, and only the run that records it tells anybody. It never
// throws at its caller: a failure is logged, the listing is matched by the
// next edit.
export class MatchingService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly deps: MatchingDeps,
  ) {}

  async run(listingId: string): Promise<void> {
    try {
      const listing = await this.deps.listings.find(listingId);
      if (listing?.status !== "OPEN") return;
      await this.match(listing);
      await this.deps.alerts.check(listing);
    } catch (error) {
      console.error(
        `rouvix-api: listing ${listingId} not matched: ${messageOf(error)}`,
      );
    }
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
    });
    for (const other of candidates) {
      const [lost, found] =
        listing.kind === "LOST" ? [listing, other] : [other, listing];
      const scored = scoreOf(lost, found, tuning.weights);
      if (scored === null || scored.score < tuning.threshold) continue;
      const created = await this.deps.matches.create(
        lost._id,
        found._id,
        scored,
      );
      if (created) await this.tell(lost, found);
    }
  }

  // Each author is told of their own listing: the notice holds that id and
  // the kind, nothing of the other side.
  private async tell(lost: ListingDocument, found: ListingDocument) {
    const results = await Promise.allSettled(
      [lost, found].map((own) =>
        this.deps.notifier.notify(own.authorId, {
          kind: "MATCH",
          listingId: own._id.toHexString(),
        }),
      ),
    );
    const failed = results.find((result) => result.status === "rejected");
    if (failed) throw failed.reason;
  }
}
