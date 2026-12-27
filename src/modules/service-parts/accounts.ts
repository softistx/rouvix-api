import type { AppMongo } from "@/config/db";
import { AccountsService, ProfileService } from "../accounts";
import type { SafePlacesService } from "../config";
import type { ListingsService } from "../listings";

import {
  InvitationMailService,
  MembersService,
  OrganisationLogos,
  OrganisationRelations,
  OrganisationsService,
} from "../organisations";
import { RegisterAttachments } from "../register";
import type { ServiceDeps } from "../services";

// Who the viewer is: the accounts over Clavix's identity, the profile, and the
// organisations with their members.
export function accountServices(
  mongo: AppMongo,
  deps: ServiceDeps,
  parts: { safePlaces: SafePlacesService; listings: ListingsService },
) {
  const relations = new OrganisationRelations(deps.auth);
  const invitationMail = new InvitationMailService({
    mailer: deps.mailer,
    from: deps.mail.from,
    uiUrl: deps.mail.uiUrl,
    identity: deps.identity,
    background: deps.background,
  });
  return {
    identity: deps.identity,
    accounts: new AccountsService(deps.auth, deps.countryDirectory),
    profile: new ProfileService(deps.auth, deps.countryDirectory),
    organisations: new OrganisationsService(mongo, deps.auth, relations, {
      safePlaces: parts.safePlaces,
      uploads: parts.listings,
      deposits: new RegisterAttachments(mongo),
      logos: new OrganisationLogos(mongo, {
        uploads: parts.listings,
        bucket: deps.media,
        now: deps.now,
      }),
      now: deps.now,
    }),
    members: new MembersService(mongo, relations, deps.now, invitationMail),
  };
}
