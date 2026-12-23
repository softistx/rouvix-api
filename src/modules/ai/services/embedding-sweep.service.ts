import type { Embedder } from "@/embedder";
import type { ListingEmbeddings } from "@/modules/listings";
import type { MatchingService } from "@/modules/matching";
import { messageOf } from "@/shared/errors";
import { embeddingHashOf } from "../ai.rules";
import type { EmbeddingsService } from "./embeddings.service";

export interface EmbeddingSweepDeps {
  embedder: Embedder;
  vectors: Pick<ListingEmbeddings, "pending">;
  embeddings: Pick<EmbeddingsService, "embed">;
  matching: Pick<MatchingService, "run">;
  log: (line: string) => void;
}

// The vectors the publish's own job missed (the embedder down, the model
// changed, a text edited meanwhile), made by the hourly retention job. Each
// listing embedded is then matched as a publish is: a match or an alert already
// told is not told again. A second run finds nothing to do.
export class EmbeddingSweep {
  constructor(private readonly deps: EmbeddingSweepDeps) {}

  // Embeds `limit` listings at most and answers how many. The first failure
  // ends the run: an embedder that is down is not asked once per listing.
  async sweep(limit: number): Promise<number> {
    const { embedder, vectors, embeddings, matching, log } = this.deps;
    if (!embedder.enabled) return 0;
    let count = 0;
    for await (const id of vectors.pending(embedder.model, embeddingHashOf)) {
      try {
        if (!(await embeddings.embed(id))) continue;
      } catch (error) {
        log(
          `rouvix-api: embedding sweep stopped at listing ${id}: ${messageOf(error)}`,
        );
        break;
      }
      await matching.run(id);
      count += 1;
      if (count >= limit) break;
    }
    return count;
  }
}
