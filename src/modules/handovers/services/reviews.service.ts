import type { ReadDocumentOf } from "@softistx/mongo";
import type { Access, Viewer } from "@/auth/access";
import type { AppMongo } from "@/config/db";
import { type Directory, sideOf } from "@/modules/conversations";
import type { TrustEvents } from "@/modules/moderation";
import type { Now } from "@/shared/dates";
import { isDuplicate } from "@/shared/duplicate-key";
import { invalidInput } from "@/shared/errors";
import {
  alreadyReviewed,
  notClaimant,
  notConfirmed,
  reviewClosed,
} from "../handovers.errors";
import { badgeEarned, reviewIssues, reviewOpen } from "../handovers.rules";
import type { reviews } from "../models";
import type { HandoverDocument } from "./handovers.service";

export type ReviewDocument = ReadDocumentOf<typeof reviews>;

export interface ReviewsDeps {
  directory: Pick<Directory, "setFinderBadge">;
  access: Pick<Access, "isOrgAgent">;
  // The stars received move the account's trust score (moderation's).
  trust: TrustEvents;
  now: Now;
}

// What each side says of the other once the handover is confirmed (spec
// §5.11): 1 to 5 stars and optional thanks, within 14 days, one per side
// (the unique index decides the race). The finder badge is recomputed when a
// finder is reviewed; a failure there is logged, never thrown.
export class ReviewsService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly deps: ReviewsDeps,
  ) {}

  // The reviews of a handover, the viewer's first.
  ofHandover(handover: HandoverDocument) {
    return this.mongo.db.reviews.findMany({
      filter: { handoverId: handover._id },
      limit: 2,
      sort: { createdAt: 1 },
    });
  }

  async create(
    viewer: Viewer,
    handover: HandoverDocument,
    input: { stars: number; thanks?: string | null | undefined },
  ) {
    const side = await sideOf(this.deps.access, viewer, handover);
    if (side === null) throw notClaimant();
    if (handover.status !== "CONFIRMED" || handover.confirmedAt === null) {
      throw notConfirmed();
    }
    const issues = reviewIssues(input);
    if (issues.length > 0) throw invalidInput(issues);
    if (!reviewOpen(handover.confirmedAt, this.deps.now())) {
      throw reviewClosed();
    }
    const toId = side === "FINDER" ? handover.claimantId : handover.finderId;
    try {
      const made = await this.mongo.as(viewer.id).db.reviews.create({
        handoverId: handover._id,
        fromId: viewer.id,
        toId,
        stars: input.stars,
        thanks: input.thanks?.trim() || null,
      });
      await this.deps.trust.record(toId, {
        kind: "review",
        stars: input.stars,
      });
      if (toId === handover.finderId) await this.refreshBadge(toId);
      return made;
    } catch (error) {
      if (isDuplicate(error)) throw alreadyReviewed();
      throw error;
    }
  }

  // The finder's badge: three confirmed handovers as finder and an average of
  // four stars or more over the reviews received for THOSE handovers. What
  // the account received as a claimant never counts, and there is no sample:
  // one review per side and handover bounds the set by the handovers.
  private async refreshBadge(finderId: string) {
    try {
      // `handovers` and `reviews` are both this module's collections (the
      // handovers module owns the two models), so reading the handovers here
      // is no cross-module read: it is not another module's collection.
      const done = await this.mongo.db.handovers.raw
        .find({ finderId, status: "CONFIRMED" }, { projection: { _id: 1 } })
        .toArray();
      const received = await this.mongo.db.reviews.raw
        .find(
          { toId: finderId, handoverId: { $in: done.map((one) => one._id) } },
          { projection: { stars: 1 } },
        )
        .toArray();
      const stars = received.map((review) => review.stars);
      await this.deps.directory.setFinderBadge(
        finderId,
        badgeEarned(done.length, stars),
      );
    } catch (error) {
      console.error(`rouvix-api: finder badge of ${finderId} failed:`, error);
    }
  }
}
