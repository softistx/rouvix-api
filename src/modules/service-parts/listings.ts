import type { AppMongo } from "@/config/db";
import { EmbeddingsService } from "../ai";
import type { ClaimsService } from "../claims";
import type { CategoriesService, CountriesService } from "../config";
import {
  IdDocumentsService,
  ListingEmbeddings,
  ListingsService,
  PhotosService,
} from "../listings";
import { RegisterAttachments } from "../register";
import type { ServiceDeps } from "../services";
import type { matchingServices } from "./matching";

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
  const entries = new RegisterAttachments(mongo);
  return new PhotosService(mongo, deps.media, documents, entries, pause);
}

// The listings, and the embedding and matching that run after a publish and
// each edit, lazily: the claims and the matching are built after the listings.
export function listingServices(
  mongo: AppMongo,
  deps: ServiceDeps,
  parts: {
    countries: CountriesService;
    categories: CategoriesService;
    photos: PhotosService;
    claims: () => ClaimsService;
    matching: () => ReturnType<typeof matchingServices>;
  },
  pause: (ms: number) => Promise<void>,
) {
  const indexing = {
    index: async (id: string) => {
      await embeddings.index(id);
      await parts.matching().matching.run(id);
    },
  };
  const listings = new ListingsService(mongo, {
    countries: parts.countries,
    categories: parts.categories,
    photos: parts.photos,
    now: deps.now,
    background: deps.background,
    indexing,
    claims: { settle: (id) => parts.claims().settle(id) },
  });
  const embeddings = new EmbeddingsService({
    embedder: deps.embedder,
    listings,
    vectors: new ListingEmbeddings(mongo),
    pause,
  });
  return { listings, embeddings };
}
