import type { AppMongo } from "@/config/db";
import type { HandoversService } from "../handovers";
import type { ListingsService } from "../listings";
import { RegisterService } from "../register";
import type { ServiceDeps } from "../services";

// The register of an organisation: its entries, published through the listings
// and handed over through the handovers.
export function registerServices(
  mongo: AppMongo,
  deps: ServiceDeps,
  parts: { listings: ListingsService; handovers: HandoversService },
) {
  return new RegisterService(mongo, { ...parts, now: deps.now });
}
