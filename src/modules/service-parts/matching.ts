import type { AppMongo } from "@/config/db";
import { AlertChecksService, AlertsService } from "../alerts";
import type { ListingsService } from "../listings";
import {
  MatchesService,
  MatchingService,
  MatchingSettingsService,
} from "../matching";
import type { ServiceDeps } from "../services";
import type { notificationsServices } from "./notifications";

// The matching module's services: the scored pairs, their settings, the saved
// alerts' checks, and the job that runs them after a listing is indexed.
export function matchingServices(
  mongo: AppMongo,
  deps: ServiceDeps,
  listings: ListingsService,
  notifier: ReturnType<typeof notificationsServices>["notifier"],
) {
  const matchingSettings = new MatchingSettingsService(mongo, deps.now);
  const matches = new MatchesService(mongo, deps.now);
  const alertChecks = new AlertChecksService(mongo, {
    notifier,
    now: deps.now,
  });
  const matching = new MatchingService(mongo, {
    listings,
    settings: matchingSettings,
    matches,
    notifier,
    alerts: alertChecks,
  });
  return {
    matches,
    matching,
    matchingSettings,
    alerts: new AlertsService(mongo, deps.vault),
  };
}
