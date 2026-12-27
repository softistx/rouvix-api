import type { AppMongo } from "@/config/db";
import { systemViewer } from "@/shared/system-viewer";
import { EmbeddingSweep } from "../ai";
import { ClaimsRetention } from "../claims";
import { ConversationsRetention } from "../conversations";
import { HandoversRetention } from "../handovers";
import { ListingEmbeddings, ListingRetention } from "../listings";
import { OrganisationLogos } from "../organisations";
import { RegisterRetention } from "../register";
import { RetentionService } from "../retention";
import type { ServiceDeps, Services } from "../services";

// The retention jobs' services, over the services of the system actor (no
// request, no viewer): each sweep is built by the module that owns the data
// and runs through that module's own service.
export function retentionServices(
  mongo: AppMongo,
  deps: Pick<ServiceDeps, "now" | "media" | "embedder" | "countryDirectory">,
  s: Pick<
    Services,
    | "photos"
    | "listings"
    | "claims"
    | "safePlaces"
    | "notifier"
    | "handovers"
    | "organisations"
    | "reports"
    | "trust"
    | "embeddings"
    | "matching"
  >,
  log: (line: string) => void,
) {
  const { now } = deps;
  return new RetentionService({
    listings: new ListingRetention(mongo, {
      photos: s.photos,
      claims: s.claims,
      safePlaces: s.safePlaces,
      notifier: s.notifier,
      now,
    }),
    claims: new ClaimsRetention(mongo, {
      listings: s.listings,
      claims: s.claims,
      now,
    }),
    handovers: new HandoversRetention(mongo, {
      listings: s.listings,
      handovers: s.handovers,
      viewer: systemViewer(now, deps.countryDirectory.fallback),
      now,
    }),
    logos: new OrganisationLogos(mongo, {
      uploads: s.listings,
      bucket: deps.media,
      now,
    }),
    register: new RegisterRetention(mongo, {
      organisations: s.organisations,
      now,
    }),
    conversations: new ConversationsRetention(mongo, {
      listings: s.listings,
      reports: s.reports,
      bucket: deps.media,
      now,
    }),
    trust: s.trust,
    embeddings: new EmbeddingSweep({
      embedder: deps.embedder,
      vectors: new ListingEmbeddings(mongo),
      embeddings: s.embeddings,
      matching: s.matching,
      log,
    }),
    log,
  });
}
