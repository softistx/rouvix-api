import type { ReadDocumentOf } from "@softistx/mongo";
import { ObjectId } from "mongodb";
import type { AppMongo } from "@/config/db";
import type { ListingDocument } from "@/modules/listings";
import type { Now } from "@/shared/dates";
import { isDuplicate } from "@/shared/duplicate-key";
import { matchCountLoader } from "../matching.data-loader";
import { matchNotFound } from "../matching.errors";
import { PUBLIC, statusOf } from "../matching.rules";
import type { MatchReason, matches, SideStatus } from "../models";

export type MatchDocument = ReadDocumentOf<typeof matches>;
export type Side = "lost" | "found";

// A match as one of its sides reads it: the side, and the other listing, which
// the masked view shows and nothing more.
export interface MatchView {
  match: MatchDocument;
  side: Side;
  other: ListingDocument;
}

const MAX_MATCHES = 50;
const UNTOLD_BATCH = 50;

// The matches (spec §5.7, §6): created by the job, listed and dismissed by the
// sides. A pair is unique (`lostId`, `foundId`), which is what keeps the job
// idempotent: a pair that exists is never created, nor told, again.
export class MatchesService {
  private counts?: ReturnType<typeof matchCountLoader>;

  constructor(
    private readonly mongo: AppMongo,
    private readonly now: Now,
  ) {}

  // Records the pair; false when it already existed (nobody is told twice).
  async create(
    lostId: ObjectId,
    foundId: ObjectId,
    scored: { score: number; reasons: MatchReason[] },
  ): Promise<boolean> {
    const now = this.now();
    try {
      await this.mongo.db.matches.raw.insertOne({
        _id: new ObjectId(),
        lostId,
        foundId,
        ...scored,
        lost: "NEW",
        found: "NEW",
        claimedAt: null,
        notifiedAt: null,
        createdAt: now,
        updatedAt: now,
      });
      return true;
    } catch (error) {
      if (isDuplicate(error)) return false;
      throw error;
    }
  }

  // The found listing was handed over: its pairs are claimed, once each
  // (`claimedAt` keeps the first instant). A write failure is thrown: the
  // handover's settle step logs it and goes on, with no retry (the retention
  // sweep of softistx/rouvix-api#14 is where a missed pair is caught).
  async settleFound(foundId: ObjectId): Promise<void> {
    const now = this.now();
    await this.mongo.db.matches.raw.updateMany(
      { foundId, claimedAt: null },
      { $set: { claimedAt: now, updatedAt: now } },
    );
  }

  // The pairs of a listing whose authors were not told yet (a run that stopped
  // or a notice that failed between the insert and `markTold`).
  untold(listingId: ObjectId): Promise<MatchDocument[]> {
    return this.mongo.db.matches.findMany({
      filter: {
        notifiedAt: null,
        $or: [{ lostId: listingId }, { foundId: listingId }],
      },
      limit: UNTOLD_BATCH,
    });
  }

  // Both authors were told: the pair is never told again.
  async markTold(id: ObjectId): Promise<void> {
    const now = this.now();
    await this.mongo.db.matches.raw.updateOne(
      { _id: id },
      { $set: { notifiedAt: now, updatedAt: now } },
    );
  }

  // The matches of a listing its side has not dismissed, best first, whose
  // other listing is still public.
  async forListing(listing: ListingDocument): Promise<MatchView[]> {
    const side: Side = listing.kind === "LOST" ? "lost" : "found";
    const own = side === "lost" ? "lostId" : "foundId";
    const found = await this.mongo.db.matches.findMany({
      filter: { [own]: listing._id, [side]: { $ne: "DISMISSED" } },
      limit: MAX_MATCHES,
      sort: { score: -1 },
    });
    const others = await this.publicListings(
      found.map((match) => (side === "lost" ? match.foundId : match.lostId)),
    );
    return found.flatMap((match) => {
      const other = others.get(
        (side === "lost" ? match.foundId : match.lostId).toHexString(),
      );
      return other ? [{ match, side, other }] : [];
    });
  }

  // How many `forListing` would list were it not capped, batched over a page.
  countFor(listing: ListingDocument): Promise<number> {
    this.counts ??= matchCountLoader(this.mongo);
    return this.counts.load(listing);
  }

  // The match and both its listings, for a guard to tell which side the
  // viewer edits; undefined for an unknown id.
  async sides(id: string) {
    const match = await this.mongo.db.matches.findById(id);
    if (match === undefined) return undefined;
    const [lost, found] = await Promise.all([
      this.mongo.db.listings.findById(match.lostId),
      this.mongo.db.listings.findById(match.foundId),
    ]);
    return { match, lost, found };
  }

  // Sets the side's state: dismissed from any, seen from new only (a dismissed
  // match is never brought back by reading it). Answers the view; the match is
  // not found when the other listing is no longer public.
  async setSide(
    view: Pick<MatchView, "match" | "side">,
    status: Exclude<SideStatus, "NEW">,
  ): Promise<MatchView> {
    const { match, side } = view;
    await this.mongo.db.matches.raw.updateOne(
      {
        _id: match._id,
        ...(status === "SEEN" && { [side]: "NEW" }),
      },
      { $set: { [side]: status, updatedAt: this.now() } },
    );
    const fresh = await this.mongo.db.matches.findById(match._id);
    return this.viewOf(fresh ?? match, side);
  }

  async viewOf(match: MatchDocument, side: Side): Promise<MatchView> {
    const otherId = side === "lost" ? match.foundId : match.lostId;
    const other = (await this.publicListings([otherId])).get(
      otherId.toHexString(),
    );
    if (other === undefined) throw matchNotFound();
    return { match, side, other };
  }

  statusFor(view: MatchView) {
    return statusOf(view.match, view.match[view.side]);
  }

  private async publicListings(ids: readonly ObjectId[]) {
    const listings = await this.mongo.db.listings.findMany({
      filter: { _id: { $in: [...ids] }, status: { $in: [...PUBLIC] } },
    });
    return new Map(listings.map((l) => [l._id.toHexString(), l]));
  }
}
