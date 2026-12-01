import type { ReadDocumentOf } from "@softistx/mongo";
import { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import type { AppMongo } from "@/config/db";
import type { SafePlacesService } from "@/modules/config";
import type { Now } from "@/shared/dates";
import { toConnection } from "@/shared/pagination";
import { quietly } from "@/shared/quietly";
import type { organisations } from "../models";
import {
  organisationNotFound,
  verificationNotRequested,
  verificationNotVerified,
} from "../organisations.errors";

export type VerificationRequest = ReadDocumentOf<typeof organisations>;

// The moderators' side of the verification (spec §5.9): the queue of the
// requests, and the three decisions. Each decision is one conditional write
// on the status it expects, so two moderators at once give one winner and the
// other a 409. A rejection or a revocation takes the partner place away
// with the badge.
export class OrganisationVerification {
  constructor(
    private readonly mongo: AppMongo,
    private readonly deps: {
      safePlaces: Pick<SafePlacesService, "dropPartner">;
      now: Now;
    },
  ) {}

  // The requests that wait, the oldest first.
  async queue(page: { first: number; after: string | null | undefined }) {
    const filter = { verificationStatus: "REQUESTED" } as const;
    const [found, totalCount] = await Promise.all([
      this.mongo.db.organisations.paginateByCursor({
        filter,
        limit: page.first,
        after: page.after ?? null,
        orderBy: "verificationRequestedAt",
        direction: "asc",
      }),
      this.mongo.db.organisations.count(filter),
    ]);
    return toConnection(page.after, found, totalCount);
  }

  async grant(moderator: Viewer, id: string) {
    const now = this.deps.now();
    await this.decide(id, "REQUESTED", {
      $set: {
        verificationStatus: "VERIFIED",
        verifiedAt: now,
        updatedAt: now,
        updatedBy: moderator.id,
      },
    });
  }

  async reject(moderator: Viewer, id: string) {
    const now = this.deps.now();
    await this.decide(id, "REQUESTED", {
      $set: {
        verificationStatus: "REJECTED",
        updatedAt: now,
        updatedBy: moderator.id,
      },
    });
    await this.dropPartner(id);
  }

  // The badge is taken back: the organisation may ask again (REJECTED).
  async revoke(moderator: Viewer, id: string) {
    const now = this.deps.now();
    await this.decide(id, "VERIFIED", {
      $set: {
        verificationStatus: "REJECTED",
        verifiedAt: null,
        isSafePlace: false,
        updatedAt: now,
        updatedBy: moderator.id,
      },
    });
    await this.dropPartner(id);
  }

  // The partner place follows the badge, after the status write: a failure is
  // logged, and the place reads as absent meanwhile (`SafePlacesService` hides
  // the place of an organisation that is not verified).
  private dropPartner(id: string) {
    return quietly("moderation drop the partner place", () =>
      this.deps.safePlaces.dropPartner(new ObjectId(id)),
    );
  }

  private async decide(
    id: string,
    expected: "REQUESTED" | "VERIFIED",
    change: { $set: Record<string, unknown> },
  ) {
    if (!ObjectId.isValid(id)) throw organisationNotFound();
    const _id = new ObjectId(id);
    const { modifiedCount } = await this.mongo.db.organisations.raw.updateOne(
      { _id, verificationStatus: expected },
      { ...change, $inc: { version: 1 } },
    );
    if (modifiedCount === 1) return;
    const now = await this.mongo.db.organisations.findById(_id);
    if (now === undefined) throw organisationNotFound();
    throw expected === "REQUESTED"
      ? verificationNotRequested(now.verificationStatus)
      : verificationNotVerified(now.verificationStatus);
  }
}
