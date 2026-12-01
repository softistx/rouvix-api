import type { AppMongo } from "@/config/db";
import { PostersService, ReceiptCounters, ReceiptsService } from "../documents";
import type { ServiceDeps } from "../services";

// The documents module's services (spec §5.14): the loss receipts with their
// numbering, and the poster.
export function documentServices(mongo: AppMongo, deps: ServiceDeps) {
  const counters = new ReceiptCounters(mongo, deps.now);
  return {
    receipts: new ReceiptsService(mongo, { now: deps.now, counters }),
    posters: new PostersService(deps.mail.uiUrl),
  };
}
