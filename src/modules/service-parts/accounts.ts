import type { AppMongo } from "@/config/db";
import {
  AccountsService,
  CredentialsService,
  ProfileService,
  SignInService,
} from "../accounts";
import type { SafePlacesService } from "../config";
import type { ListingsService } from "../listings";

import {
  MembersService,
  OrganisationRelations,
  OrganisationsService,
} from "../organisations";
import type { ServiceDeps } from "../services";

// Who the viewer is: the accounts and sign-in over janus, the profile, and the
// organisations with their members.
export function accountServices(
  mongo: AppMongo,
  deps: ServiceDeps,
  parts: { safePlaces: SafePlacesService; listings: ListingsService },
) {
  const relations = new OrganisationRelations(deps.auth);
  return {
    accounts: new AccountsService(deps.auth),
    signIn: new SignInService(deps.auth, {
      sms: deps.sms,
      background: deps.background,
      now: deps.now,
    }),
    credentials: new CredentialsService(deps.auth, {
      mailer: deps.mailer,
      from: deps.mail.from,
      uiUrl: deps.mail.uiUrl,
      background: deps.background,
    }),
    profile: new ProfileService(deps.auth),
    organisations: new OrganisationsService(mongo, deps.auth, relations, {
      safePlaces: parts.safePlaces,
      uploads: parts.listings,
      now: deps.now,
    }),
    members: new MembersService(mongo, relations, deps.now),
  };
}
