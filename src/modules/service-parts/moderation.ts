import { ObjectId } from "mongodb";
import { janusAccess } from "@/auth/access";
import type { AppMongo } from "@/config/db";
import type { AccountsService } from "../accounts";
import type { SafePlacesService } from "../config";
import type { ListingsService } from "../listings";
import {
  ModerationAccountsService,
  ModerationService,
  type ReportSubjectsDeps,
  ReportSubjectsService,
  ReportsService,
  SuspensionsService,
  TrustService,
} from "../moderation";
import {
  type OrganisationsService,
  OrganisationVerification,
} from "../organisations";
import type { ServiceDeps } from "../services";
import type { notificationsServices } from "./notifications";

// The moderation module's services (spec §5.13): the one store of reports,
// the trust score, the suspensions, the audit log, the verification queue and
// the decisions of the moderators, over the modules whose targets they act on.
export function moderationServices(
  mongo: AppMongo,
  deps: ServiceDeps,
  parts: {
    listings: ListingsService;
    accounts: AccountsService;
    organisations: OrganisationsService;
    safePlaces: SafePlacesService;
    notifier: ReturnType<typeof notificationsServices>["notifier"];
    // The chat is built after moderation: asked only when a message is read.
    messages: ReportSubjectsDeps["messages"];
  },
) {
  const access = janusAccess(deps.auth);
  const { audit } = deps;
  const trust = new TrustService(mongo, { auth: deps.auth, now: deps.now });
  const reports = new ReportsService(mongo, {
    access,
    now: deps.now,
    targets: {
      listing: async (id) => {
        const found = await parts.listings.find(id);
        return found?.status === "OPEN" || found?.status === "CLAIMED"
          ? { authorId: found.authorId, orgId: found.orgId }
          : undefined;
      },
      account: async (id) => (await parts.accounts.find(id)) !== null,
      organisation: async (id) =>
        (await parts.organisations.slugOf(new ObjectId(id))) !== null,
    },
  });
  const verification = new OrganisationVerification(mongo, {
    safePlaces: parts.safePlaces,
    now: deps.now,
  });
  const suspensions = new SuspensionsService(mongo, deps.now);
  const moderation = new ModerationService({
    reports,
    suspensions,
    trust,
    audit,
    access,
    listings: parts.listings,
    accounts: parts.accounts,
    notifier: parts.notifier,
    verification,
  });
  const reportSubjects = new ReportSubjectsService({
    listings: parts.listings,
    messages: parts.messages,
    accounts: parts.accounts,
    organisations: parts.organisations,
    identity: deps.identity,
    countries: deps.countryDirectory,
    trust,
    audit,
  });
  const moderationAccounts = new ModerationAccountsService({
    accounts: parts.accounts,
    access,
  });
  return {
    audit,
    trust,
    reports,
    reportSubjects,
    suspensions,
    verification,
    moderation,
    moderationAccounts,
  };
}
