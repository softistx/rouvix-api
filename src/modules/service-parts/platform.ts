import type { AppMongo } from "@/config/db";
import { InvitationMailService } from "../organisations";
import {
  PlatformChangesService,
  PlatformConsoleService,
  PlatformOrganisationsService,
} from "../platform";
import type { ServiceDeps } from "../services";

// The platform console: its operators, and what they read and change of the
// organisations.
export function platformServices(mongo: AppMongo, deps: ServiceDeps) {
  const organisations = new PlatformOrganisationsService(mongo, deps.now);
  const invitationMail = new InvitationMailService({
    mailer: deps.mailer,
    from: deps.mail.from,
    uiUrl: deps.mail.uiUrl,
    identity: deps.identity,
    background: deps.background,
  });
  return {
    console: new PlatformConsoleService(
      deps.platform,
      deps.issuer,
      deps.identity,
      organisations,
    ),
    organisations,
    changes: new PlatformChangesService(
      mongo,
      deps.platform.log,
      invitationMail,
      deps.now,
    ),
  };
}
