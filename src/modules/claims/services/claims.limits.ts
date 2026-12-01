import { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import type { AppMongo } from "@/config/db";
import type { TrustScores } from "@/modules/conversations";
import type { ListingDocument } from "@/modules/listings";
import type { Now } from "@/shared/dates";
import { alreadyClaimed, claimLimit, dailyLimit } from "../claims.errors";
import {
  MAX_CLAIMS_PER_DAY,
  MAX_OPEN_CLAIMS,
  MAX_OPEN_CLAIMS_LOW_TRUST,
} from "../claims.rules";
import { dayWindowStart, secondsUntilFree } from "../claims.utils";
import type { ClaimDocument } from "./claims.service";

// The limits of the claims (spec §5.9), each held under races: a read-then-write
// check lets parallel calls past it, so what can be reserved is reserved by an
// atomic write first, and what is counted is counted again after the insert,
// the later claims taken back.
export class ClaimLimits {
  constructor(
    private readonly mongo: AppMongo,
    private readonly now: Now,
    private readonly trust: Pick<TrustScores, "isLow">,
  ) {}

  // The cheap refusals before anything is compared: a claim already waiting
  // or accepted on the listing, the open limit and the daily limit.
  async precheck(viewer: Viewer, listing: ListingDocument) {
    const { claims } = this.mongo.db;
    const same = await claims.count({
      claimantId: viewer.id,
      listingId: listing._id,
      status: { $in: ["PENDING", "ACCEPTED"] },
    });
    if (same > 0) throw alreadyClaimed();
    const open = await claims.count({
      claimantId: viewer.id,
      status: "PENDING",
    });
    const cap = await this.openCap(viewer);
    if (open >= cap) throw claimLimit(cap);
    const late = await this.dailyOverflow(viewer);
    if (late !== undefined) throw late;
  }

  // One more proof tried on the listing, counted by an atomic increment
  // BEFORE the digits are compared: the answer is the count after it. The
  // caller compares only while it is within the allowed number, so parallel
  // guesses cannot make more comparisons than that.
  async reserveProof(viewer: Viewer, listing: ListingDocument) {
    return this.bump(viewer, listing, 1);
  }

  // A proof that matched is given back: only wrong ones count to the lock.
  async giveBackProof(viewer: Viewer, listing: ListingDocument) {
    await this.bump(viewer, listing, -1);
  }

  // After the insert: the claims counted again. A claim past the open or the
  // daily limit is taken back and its refusal answered; nothing when it fits.
  async afterInsert(viewer: Viewer, created: ClaimDocument) {
    const open = await this.mongo.db.claims.count({
      claimantId: viewer.id,
      status: "PENDING",
    });
    const cap = await this.openCap(viewer);
    const refusal =
      open > cap ? claimLimit(cap) : await this.dailyOverflow(viewer, 1);
    if (refusal === undefined) return undefined;
    await this.mongo.db.claims.delete(created._id.toHexString());
    return refusal;
  }

  // The open claims an account may hold: fewer below the low-trust line.
  private async openCap(viewer: Viewer) {
    return (await this.trust.isLow(viewer.id))
      ? MAX_OPEN_CLAIMS_LOW_TRUST
      : MAX_OPEN_CLAIMS;
  }

  private async bump(viewer: Viewer, listing: ListingDocument, by: 1 | -1) {
    const now = this.now();
    const row = await this.mongo.db.claimAttempts.raw.findOneAndUpdate(
      { claimantId: viewer.id, listingId: listing._id },
      {
        $inc: { count: by },
        $set: { updatedAt: now },
        $setOnInsert: { _id: new ObjectId(), createdAt: now },
      },
      { upsert: true, returnDocument: "after" },
    );
    return row?.count ?? by;
  }

  // The refusal when the claims of the last day are past the cap (`over`
  // counts the claim just inserted, which is in the window).
  private async dailyOverflow(viewer: Viewer, over = 0) {
    const now = this.now();
    const recent = await this.mongo.db.claims.findMany({
      filter: {
        claimantId: viewer.id,
        createdAt: { $gte: dayWindowStart(now) },
      },
      limit: MAX_CLAIMS_PER_DAY + over,
      sort: { createdAt: 1 },
    });
    const oldest = recent[0];
    if (recent.length < MAX_CLAIMS_PER_DAY + over || oldest === undefined) {
      return undefined;
    }
    return dailyLimit(
      MAX_CLAIMS_PER_DAY,
      secondsUntilFree(oldest.createdAt, now),
    );
  }
}
