import type { EmbeddingSweep } from "@/modules/ai";
import type { ClaimsRetention } from "@/modules/claims";
import type { ConversationsRetention } from "@/modules/conversations";
import type { HandoversRetention } from "@/modules/handovers";
import type { ListingRetention } from "@/modules/listings";
import type { TrustService } from "@/modules/moderation";
import type { OrganisationLogos } from "@/modules/organisations";
import type { RegisterRetention } from "@/modules/register";
import {
  EMBEDDING_BATCH,
  type RetentionJob,
  TRUST_BATCH,
} from "../retention.rules";

export interface RetentionSweeps {
  listings: Pick<
    ListingRetention,
    "remind" | "expire" | "flagUnclaimedIds" | "purgeEnded"
  >;
  claims: Pick<ClaimsRetention, "revertStaleAccepts" | "sweepSelfies">;
  handovers: Pick<HandoversRetention, "settleConfirmed">;
  logos: Pick<OrganisationLogos, "sweepOrphans">;
  register: Pick<RegisterRetention, "proposeDestructions">;
  conversations: Pick<ConversationsRetention, "purge">;
  trust: Pick<TrustService, "refreshStale">;
  embeddings: Pick<EmbeddingSweep, "sweep">;
  log: (line: string) => void;
}

// Runs one retention job by name and logs its count. The jobs write only
// through the services of the module that owns the data; each is idempotent,
// so a job run twice, or two runs overlapping, changes nothing the second
// time. A failure is logged and thrown, so the queue tries the job again.
export class RetentionService {
  constructor(private readonly sweeps: RetentionSweeps) {}

  async run(job: RetentionJob): Promise<number> {
    try {
      const count = await this.dispatch(job);
      this.sweeps.log(`rouvix-api: retention ${job}: ${count}`);
      return count;
    } catch (error) {
      this.sweeps.log(
        `rouvix-api: retention ${job} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw error;
    }
  }

  private dispatch(job: RetentionJob): Promise<number> {
    const { listings, claims, handovers, register, conversations } =
      this.sweeps;
    const { trust, embeddings, logos } = this.sweeps;
    switch (job) {
      case "expiry-reminder":
        return listings.remind();
      case "expiry":
        return listings.expire();
      case "id-unclaimed":
        return listings.flagUnclaimedIds();
      case "id-data":
        return listings.purgeEnded();
      case "selfies":
        return claims.sweepSelfies();
      case "logos":
        return logos.sweepOrphans();
      case "destruction":
        return register.proposeDestructions();
      case "chats":
        return conversations.purge();
      case "accepts":
        return claims.revertStaleAccepts();
      case "settle":
        return handovers.settleConfirmed();
      case "trust":
        return trust.refreshStale(TRUST_BATCH);
      case "embeddings":
        return embeddings.sweep(EMBEDDING_BATCH);
    }
  }
}
