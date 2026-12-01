import type { AppMongo } from "@/config/db";
import type { CountriesService } from "../config";
import { IdDocumentsService, PhotosService } from "../listings";
import type { ServiceDeps } from "../services";

// The photo service and the ID documents it hands the photos of an ID to.
export function photoServices(
  mongo: AppMongo,
  deps: ServiceDeps,
  countries: CountriesService,
  pause: (ms: number) => Promise<void>,
) {
  const documents = new IdDocumentsService({
    bucket: deps.media,
    ocr: deps.ocr,
    redactor: deps.redactor,
    vault: deps.vault,
    countries,
    now: deps.now,
    pause,
  });
  return new PhotosService(mongo, deps.media, documents, pause);
}
