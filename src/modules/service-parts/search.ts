import type { AppMongo } from "@/config/db";
import { GeocodingService } from "../config";
import { MapService, SearchService } from "../search";
import type { ServiceDeps } from "../services";

// The reads of the map and of the text search, and the geocoding behind the
// address fields.
export function searchServices(mongo: AppMongo, deps: ServiceDeps) {
  return {
    search: new SearchService(mongo, { now: deps.now, ranker: deps.ranker }),
    map: new MapService(mongo, { now: deps.now }),
    geocoding: new GeocodingService(deps.geocoder),
  };
}
