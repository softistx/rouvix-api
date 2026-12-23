import { janusAccess } from "@/auth/access";
import type { AppMongo } from "@/config/db";
import type { AccountsService } from "../accounts";
import type { SafePlacesService } from "../config";
import { ConversationsService, janusDirectory } from "../conversations";
import { HandoversService, ReviewsService } from "../handovers";
import type { ListingsService } from "../listings";
import type { MatchesService } from "../matching";
import type { ReportsService, TrustService } from "../moderation";

import type { OrganisationsService } from "../organisations";
import type { RegisterService } from "../register";
import type { ServiceDeps } from "../services";
import type { notificationsServices } from "./notifications";

// The chat of an accepted claim and the handover that follows it: masked
// conversations (display names and trust come from janus through ports), the
// handover of the item with its safe places, and the reviews. `matches` is
// read when a handover settles, after every service exists.
export function chatServices(
  mongo: AppMongo,
  deps: ServiceDeps,
  parts: {
    accounts: AccountsService;
    safePlaces: SafePlacesService;
    organisations: OrganisationsService;
    listings: ListingsService;
    matches: () => MatchesService;
    register: () => RegisterService;
    notifier: ReturnType<typeof notificationsServices>["notifier"];
    reports: ReportsService;
    trust: TrustService;
  },
) {
  const { notifier, listings, safePlaces, organisations, trust } = parts;
  const access = janusAccess(deps.auth);
  const conversations = new ConversationsService(mongo, {
    access,
    organisations,
    directory: janusDirectory(parts.accounts, deps.identity),
    uploads: listings,
    trust,
    reports: parts.reports,
    notifier,
    background: deps.background,
    now: deps.now,
  });
  const handovers = new HandoversService(mongo, {
    access,
    safePlaces,
    listings,
    matches: { settleFound: (id) => parts.matches().settleFound(id) },
    register: {
      handedOver: (viewer, handover) =>
        parts.register().handedOver(viewer, handover),
    },
    notifier,
    trust,
    background: deps.background,
    vault: deps.vault,
    now: deps.now,
  });
  const reviews = new ReviewsService(mongo, {
    access,
    directory: janusDirectory(parts.accounts, deps.identity),
    trust,
    now: deps.now,
  });
  return { conversations, handovers, reviews };
}
