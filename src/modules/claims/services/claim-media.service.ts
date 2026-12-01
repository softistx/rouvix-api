import type { Access, Viewer } from "@/auth/access";
import { editsOwned } from "@/auth/guards";
import type { AppMongo } from "@/config/db";
import type { AuditWriter } from "@/modules/moderation";
import type { Now } from "@/shared/dates";

// The most reads one claim's selfie keeps a note of.
export const MAX_SELFIE_VIEWS = 50;

// The rules of the `/media/claim-selfies` kind, for one request: who reads a
// selfie. Only an editor of the claim's listing (its author, or an agent of
// its organisation), and only once the digits matched; never the claimant,
// never a visitor. Each read that is allowed is noted on the claim (spec §8:
// a selfie's reads are audited).
export class ClaimMedia {
  constructor(
    private readonly options: {
      viewer: Viewer | null;
      access: Access;
      mongo: AppMongo;
      now: Now;
      audit: AuditWriter;
    },
  ) {}

  async mayRead(key: string): Promise<boolean> {
    const { viewer, mongo, now } = this.options;
    if (viewer === null || viewer.suspendedAt !== null) return false;
    const claim = await mongo.db.claims.findFirst({ selfieKey: key });
    if (claim === undefined || claim.digitsMatched !== true) return false;
    const listing = await mongo.db.listings.findById(
      claim.listingId.toHexString(),
    );
    if (
      listing === undefined ||
      !(await editsOwned(this.options, viewer, listing))
    ) {
      return false;
    }
    // The read is also in the moderators' audit log, and fails closed: when
    // the line cannot be written the read is refused.
    await this.options.audit.recordRead({
      actorId: viewer.id,
      action: "selfie.read",
      targetType: "claim",
      targetId: claim._id.toHexString(),
    });
    // One atomic push, the list cut to its last fifty: parallel reads each
    // leave their note.
    await mongo.as(viewer.id).db.claims.update(claim._id.toHexString(), {
      $push: {
        selfieViews: {
          $each: [{ accountId: viewer.id, at: now() }],
          $slice: -MAX_SELFIE_VIEWS,
        },
      },
    });
    return true;
  }
}
