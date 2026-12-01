import type { AppMongo } from "@/config/db";
import { RemotePhotoGuard, SuggestionsService, UsageService } from "../ai";
import type { CategoriesService, CountriesService } from "../config";
import type { ListingsService, PhotosService } from "../listings";
import type { ServiceDeps } from "../services";

// The gate of every call that would send a photo off the VPS (an ID
// document's never passes) and the object describer behind it.
export function suggestionServices(
  mongo: AppMongo,
  deps: ServiceDeps,
  parts: {
    countries: CountriesService;
    categories: CategoriesService;
    photos: PhotosService;
    listings: ListingsService;
  },
) {
  const { countries, categories, photos, listings } = parts;
  const remotePhotos = new RemotePhotoGuard({
    ocr: deps.ocr,
    categories,
    countries,
    idPhoto: (key) => listings.isIdPhoto(key),
    now: deps.now,
  });
  const suggestions = new SuggestionsService({
    guard: remotePhotos,
    describer: deps.describer,
    usage: new UsageService(mongo, {
      now: deps.now,
      dailyCap: deps.claudeDailyCap,
    }),
    photos,
    categories,
  });
  return { remotePhotos, suggestions };
}
