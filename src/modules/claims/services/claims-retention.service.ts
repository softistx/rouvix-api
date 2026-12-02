import type { AppMongo } from "@/config/db";
import type { ListingsService } from "@/modules/listings";
import { ENDED_STATUSES } from "@/modules/listings";
import type { Now } from "@/shared/dates";
import { SELFIE_KIND } from "../claims.media";
import {
  ACCEPT_GRACE_MS,
  ORPHAN_SELFIE_MS,
  SELFIE_FREE_STATUSES,
  SWEEP_BATCH,
} from "../claims.retention";
import type { ClaimsService } from "./claims.service";

export interface ClaimsRetentionDeps {
  listings: Pick<ListingsService, "find" | "orphanUploads">;
  // Page size of the orphan sweep (tests shrink it).
  page?: number;
  claims: Pick<ClaimsService, "settle" | "dropSelfie">;
  now: Now;
}

// The claims' retention sweeps (spec §7), run by the jobs with the system
// actor. Each is idempotent and writes conditionally, so two runs overlapping
// change a claim once.
export class ClaimsRetention {
  constructor(
    private readonly mongo: AppMongo,
    private readonly deps: ClaimsRetentionDeps,
  ) {}

  // An accepted claim whose listing is still open after the grace was cut by a
  // crash between the two writes of an accept: it waits again. The write is
  // conditional on the claim still being the accepted one read here.
  async revertStaleAccepts(): Promise<number> {
    const before = new Date(this.deps.now().getTime() - ACCEPT_GRACE_MS);
    const stale = await this.mongo.db.claims.findMany({
      filter: { status: "ACCEPTED", decidedAt: { $lte: before } },
      limit: SWEEP_BATCH,
      sort: { decidedAt: 1 },
    });
    let reverted = 0;
    for (const claim of stale) {
      const listing = await this.deps.listings.find(
        claim.listingId.toHexString(),
      );
      if (listing?.status !== "OPEN") continue;
      const back = await this.mongo.db.claims.updateMany(
        { _id: claim._id, status: "ACCEPTED", decidedAt: claim.decidedAt },
        { status: "PENDING", decidedAt: null },
      );
      if (back === 0) continue;
      // The accept's second write may have landed between the read and the
      // revert: put the acceptance back when the listing is now claimed.
      const now = await this.deps.listings.find(claim.listingId.toHexString());
      if (now?.status === "CLAIMED") {
        await this.mongo.db.claims.updateMany(
          { _id: claim._id, status: "PENDING", decidedAt: null },
          { status: "ACCEPTED", decidedAt: claim.decidedAt },
        );
      } else reverted += 1;
    }
    return reverted;
  }

  // Every selfie that no claim needs: those of a claim that is over, those of
  // a live claim whose listing ended (settled again), and uploads no claim
  // ever took. Answers how many selfie objects were dropped.
  async sweepSelfies(): Promise<number> {
    const { claims } = this.mongo.db;
    let dropped = 0;
    const done = await claims.findMany({
      filter: {
        selfieKey: { $ne: null },
        status: { $in: [...SELFIE_FREE_STATUSES] },
      },
      limit: SWEEP_BATCH,
    });
    for (const claim of done) {
      if (!(await this.deps.claims.dropSelfie(claim.selfieKey))) continue;
      dropped += await claims.updateMany(
        { _id: claim._id, selfieKey: claim.selfieKey },
        { selfieKey: null },
      );
    }
    dropped += await this.settleEnded();
    return dropped + (await this.dropOrphans());
  }

  private async settleEnded() {
    const live = await this.mongo.db.claims.findMany({
      filter: {
        selfieKey: { $ne: null },
        status: { $in: ["PENDING", "ACCEPTED"] },
      },
      limit: SWEEP_BATCH,
    });
    const seen = new Set<string>();
    let settled = 0;
    for (const claim of live) {
      const id = claim.listingId.toHexString();
      if (seen.has(id)) continue;
      seen.add(id);
      const listing = await this.deps.listings.find(id);
      if (
        listing !== undefined &&
        !(ENDED_STATUSES as readonly string[]).includes(listing.status)
      )
        continue;
      await this.deps.claims.settle(id);
      settled += 1;
    }
    return settled;
  }

  private async dropOrphans() {
    const before = new Date(this.deps.now().getTime() - ORPHAN_SELFIE_MS);
    const page = this.deps.page ?? SWEEP_BATCH;
    let after: string | null = null;
    let dropped = 0;
    for (;;) {
      const uploads = await this.deps.listings.orphanUploads(
        SELFIE_KIND,
        before,
        after,
        page,
      );
      for (const upload of uploads) {
        const key = upload._id;
        if (await this.mongo.db.claims.count({ selfieKey: key })) continue;
        if (await this.deps.claims.dropSelfie(key)) dropped += 1;
      }
      if (uploads.length < page) return dropped;
      after = uploads[uploads.length - 1]?._id ?? null;
    }
  }
}
