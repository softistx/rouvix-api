import type { Viewer } from "@/auth/access";
import type { AppMongo } from "@/config/db";
import type { ListingsService } from "@/modules/listings";
import type { Now } from "@/shared/dates";
import {
  SETTLE_BATCH,
  SETTLE_GRACE_MS,
  SETTLE_WINDOW_MS,
} from "../handovers.retention";
import type { HandoversService } from "./handovers.service";

export interface HandoversRetentionDeps {
  listings: Pick<ListingsService, "find">;
  handovers: Pick<HandoversService, "settle">;
  viewer: Viewer;
  now: Now;
}

// The settle sweep: a confirmed handover whose listing is still `CLAIMED`
// lost its settling (a crash after the confirm). It runs the same steps again
// (close as recovered, claim the match, mark the register entry), each of them
// idempotent; the claimant is not told twice.
export class HandoversRetention {
  constructor(
    private readonly mongo: AppMongo,
    private readonly deps: HandoversRetentionDeps,
  ) {}

  async settleConfirmed(): Promise<number> {
    const now = this.deps.now().getTime();
    const before = new Date(now - SETTLE_GRACE_MS);
    const since = new Date(now - SETTLE_WINDOW_MS);
    const confirmed = await this.mongo.db.handovers.findMany({
      filter: {
        status: "CONFIRMED",
        confirmedAt: { $lte: before, $gte: since },
      },
      limit: SETTLE_BATCH,
      sort: { confirmedAt: -1 },
    });
    let settled = 0;
    for (const handover of confirmed) {
      const listing = await this.deps.listings.find(
        handover.listingId.toHexString(),
      );
      if (listing?.status !== "CLAIMED") continue;
      await this.deps.handovers.settle(this.deps.viewer, handover, {
        tell: false,
      });
      settled += 1;
    }
    return settled;
  }
}
