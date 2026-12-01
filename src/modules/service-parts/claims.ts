import type { AppMongo } from "@/config/db";
import { ClaimsService } from "../claims";
import type { ConversationsService, TrustScores } from "../conversations";
import type { ListingsService } from "../listings";
import type { TrustEvents } from "../moderation";
import type { ServiceDeps } from "../services";
import type { notificationsServices } from "./notifications";

// The claims' service: it settles a listing's claims when the listing closes,
// and moves the listing to `CLAIMED` when a claim is accepted.
export function claimsServices(
  mongo: AppMongo,
  deps: ServiceDeps,
  listings: ListingsService,
  notifier: ReturnType<typeof notificationsServices>["notifier"],
  conversations: ConversationsService,
  trust: TrustEvents & TrustScores,
) {
  return new ClaimsService(mongo, {
    listings,
    conversations,
    notifier,
    trust,
    vault: deps.vault,
    bucket: deps.media,
    background: deps.background,
    now: deps.now,
  });
}
