import type { AppMongo } from "@/config/db";
import { RemotePhotoGuard, SuggestionsService, UsageService } from "./ai";
import { AlertChecksService, AlertsService } from "./alerts";
import { ClaimsService } from "./claims";
import type {
  CategoriesService,
  CountriesService,
  SafePlacesService,
} from "./config";
import {
  ConversationsService,
  janusDirectory,
  janusTrustScores,
  LOW_TRUST,
} from "./conversations";
import { HandoversService, ReviewsService } from "./handovers";
import {
  IdDocumentsService,
  type ListingsService,
  PhotosService,
} from "./listings";
import {
  MatchesService,
  MatchingService,
  MatchingSettingsService,
} from "./matching";
import {
  NoticesService,
  type NotifyDeps,
  NotifyService,
  PushSubscriptions,
  SettingsService,
} from "./notifications";

import type { ServiceDeps } from "./services";

// The notifications module's services: the three an account reads and writes,
// and the one door the later slices call to tell an account something.
export function notificationsServices(
  mongo: AppMongo,
  deps: ServiceDeps,
  listing: NotifyDeps["listing"],
) {
  const notices = new NoticesService(mongo, deps.now);
  const settings = new SettingsService(mongo, deps.auth, deps.now);
  const subscriptions = new PushSubscriptions(
    mongo,
    deps.push.available,
    deps.now,
  );
  return {
    notices,
    settings,
    subscriptions,
    notifier: new NotifyService({
      auth: deps.auth,
      notices,
      settings,
      subscriptions,
      push: deps.push,
      mailer: deps.mailer,
      background: deps.background,
      listing,
      mail: deps.mail,
    }),
  };
}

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

// The claims' service: it settles a listing's claims when the listing closes,
// and moves the listing to `CLAIMED` when a claim is accepted.
export function claimsServices(
  mongo: AppMongo,
  deps: ServiceDeps,
  listings: ListingsService,
  notifier: ReturnType<typeof notificationsServices>["notifier"],
  conversations: ConversationsService,
) {
  return new ClaimsService(mongo, {
    listings,
    conversations,
    notifier,
    vault: deps.vault,
    bucket: deps.media,
    background: deps.background,
    now: deps.now,
  });
}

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

// The chat of an accepted claim, masked: display names and trust come from
// janus through ports.
export function conversationsServices(
  mongo: AppMongo,
  deps: ServiceDeps,
  notifier: ReturnType<typeof notificationsServices>["notifier"],
) {
  return new ConversationsService(mongo, {
    directory: janusDirectory(deps.auth),
    trust: janusTrustScores(deps.auth, LOW_TRUST),
    notifier,
    background: deps.background,
    now: deps.now,
  });
}

// The handover of a conversation's item and the reviews that follow it.
export function handoversServices(
  mongo: AppMongo,
  deps: ServiceDeps,
  parts: {
    safePlaces: SafePlacesService;
    listings: ListingsService;
    matches: MatchesService;
    notifier: ReturnType<typeof notificationsServices>["notifier"];
  },
) {
  return {
    handovers: new HandoversService(mongo, {
      ...parts,
      background: deps.background,
      vault: deps.vault,
      now: deps.now,
    }),
    reviews: new ReviewsService(mongo, {
      directory: janusDirectory(deps.auth),
      now: deps.now,
    }),
  };
}
