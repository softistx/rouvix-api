import type { AppMongo } from "@/config/db";
import { systemViewer } from "@/shared/system-viewer";
import { ClaimsRetention } from "../claims";
import { ConversationsRetention } from "../conversations";
import { HandoversRetention } from "../handovers";
import { ListingRetention } from "../listings";
import { RegisterRetention } from "../register";
import { RetentionService } from "../retention";
import type { ServiceDeps, Services } from "../services";

// The retention jobs' services, over the services of the system actor (no
// request, no viewer): each sweep is built by the module that owns the data
// and runs through that module's own service.
export function retentionServices(
  mongo: AppMongo,
  deps: Pick<ServiceDeps, "now" | "media">,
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
  >,
  log: (line: string) => void = console.log,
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
      viewer: systemViewer(now),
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
    log,
  });
}
