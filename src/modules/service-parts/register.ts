import type { AppMongo } from "@/config/db";
import type { ClaimsService } from "../claims";
import type { CategoriesService } from "../config";
import { janusDirectory } from "../conversations";
import type { HandoversService } from "../handovers";
import type { ListingsService } from "../listings";
import { RegisterService } from "../register";
import type { ServiceDeps } from "../services";

// The register of an organisation: its entries, published through the listings
// and handed over through the handovers.
export function registerServices(
  mongo: AppMongo,
  deps: ServiceDeps,
  parts: {
    listings: ListingsService;
    handovers: HandoversService;
    categories: CategoriesService;
    claims: () => ClaimsService;
  },
) {
  return new RegisterService(mongo, {
    ...parts,
    directory: janusDirectory(deps.auth, deps.identity),
    now: deps.now,
  });
}
