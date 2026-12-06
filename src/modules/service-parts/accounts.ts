import type { AppMongo } from "@/config/db";
import { AccountsService, ProfileService } from "../accounts";
import type { SafePlacesService } from "../config";
import type { ListingsService } from "../listings";

import {
  MembersService,
  OrganisationRelations,
  OrganisationsService,
} from "../organisations";
import type { ServiceDeps } from "../services";

// Who the viewer is: the accounts over Clavix's identity, the profile, and the
// organisations with their members.
export function accountServices(
  mongo: AppMongo,
  deps: ServiceDeps,
  parts: { safePlaces: SafePlacesService; listings: ListingsService },
) {
  const relations = new OrganisationRelations(deps.auth);
  return {
    identity: deps.identity,
    accounts: new AccountsService(deps.auth),
    profile: new ProfileService(deps.auth),
    organisations: new OrganisationsService(mongo, deps.auth, relations, {
      safePlaces: parts.safePlaces,
      uploads: parts.listings,
      now: deps.now,
    }),
    members: new MembersService(mongo, relations, deps.now),
  };
}
