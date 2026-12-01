import type { ObjectId } from "mongodb";
import type { AppMongo } from "@/config/db";
import type { OrganisationsService } from "@/modules/organisations";
import type { Now } from "@/shared/dates";
import { DAY_MS } from "@/shared/dates";
import { scoped } from "@/tenancy";
import { ORGANISATION_PAGE } from "../register.retention";

export interface RegisterRetentionDeps {
  organisations: Pick<OrganisationsService, "destructionDelays">;
  now: Now;
}

// The register's destruction proposals (spec §7): an item kept past its
// organisation's `destructionDelayDays` is marked as proposed for destruction,
// through that organisation's scope. Nothing is ever destroyed here: an agent
// does it (`RegisterService.destroy`), and may leave a proposal standing.
export class RegisterRetention {
  constructor(
    private readonly mongo: AppMongo,
    private readonly deps: RegisterRetentionDeps,
  ) {}

  async proposeDestructions(): Promise<number> {
    const now = this.deps.now();
    let proposed = 0;
    let after: ObjectId | null = null;
    for (;;) {
      const page = await this.deps.organisations.destructionDelays({
        after,
        limit: ORGANISATION_PAGE,
      });
      for (const organisation of page) {
        const entries = scoped(this.mongo.db.registerEntries, organisation._id);
        proposed += await entries.updateMany(
          {
            status: { $in: ["STORED", "PUBLISHED"] },
            destructionProposedAt: null,
            receivedAt: {
              $lte: new Date(
                now.getTime() - organisation.destructionDelayDays * DAY_MS,
              ),
            },
          },
          { destructionProposedAt: now },
        );
      }
      const last = page.at(-1);
      if (last === undefined || page.length < ORGANISATION_PAGE) break;
      after = last._id;
    }
    return proposed;
  }
}
