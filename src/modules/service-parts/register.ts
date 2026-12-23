import type { AppMongo } from "@/config/db";
import type { AccountsService } from "../accounts";
import type { ClaimsService } from "../claims";
import type { CategoriesService } from "../config";
import { janusDirectory } from "../conversations";
import type { HandoversService } from "../handovers";
import type { ListingsService } from "../listings";
import type { OrganisationsService } from "../organisations";
import { RegisterService } from "../register";
import type { ServiceDeps } from "../services";

// The register of an organisation: its entries, published through the listings
// and handed over through the handovers.
export function registerServices(
  mongo: AppMongo,
  deps: ServiceDeps,
  {
    accounts,
    ...parts
  }: {
    accounts: AccountsService;
    listings: ListingsService;
    organisations: OrganisationsService;
    handovers: HandoversService;
    categories: CategoriesService;
    claims: () => ClaimsService;
  },
) {
  return new RegisterService(mongo, {
    ...parts,
    directory: janusDirectory(accounts, deps.identity),
    now: deps.now,
  });
}
