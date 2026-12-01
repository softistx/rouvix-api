import type { MediaBucket } from "@softistx/alxia-media";
import type { Mailer } from "@softistx/mail";
import type { Viewer } from "@/auth/access";
import type { Auth } from "@/auth/auth";
import type { AppMongo } from "@/config/db";
import type { ObjectDescriber } from "@/describer";
import type { Embedder } from "@/embedder";
import type { Geocoder } from "@/geocoder";
import type { Ocr } from "@/ocr";
import type { PushSender } from "@/push";
import type { ImageRedactor } from "@/redactor";
import type { Background } from "@/shared/background";
import type { Now } from "@/shared/dates";
import type { SmsSender } from "@/sms";
import type { IdVault } from "@/vault";
import { AccountsService, ProfileService, SignInService } from "./accounts";
import {
  EmbeddingsService,
  RemotePhotoGuard,
  SuggestionsService,
  UsageService,
} from "./ai";
import { AlertChecksService, AlertsService } from "./alerts";
import {
  CategoriesService,
  CountriesService,
  GeocodingService,
  SafePlacesService,
} from "./config";
import {
  IdDocumentsService,
  ListingEmbeddings,
  ListingsService,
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
import {
  MembersService,
  OrganisationRelations,
  OrganisationsService,
} from "./organisations";
import { type ListingRanker, MapService, SearchService } from "./search";

export interface ServiceDeps {
  // The database, as the request's viewer writes it (stamped as the actor).
  mongo: AppMongo;
  auth: Pick<Auth, "accounts" | "permissions">;
  now: Now;
  // The ports the sign-in sends its code through and the notifications' mail
  // goes by, passed explicitly and never defaulted: the SMS provider and the
  // mailer.
  sms: SmsSender;
  mailer: Mailer;
  // The geocoding provider, passed explicitly and never defaulted.
  geocoder: Geocoder;
  // The private bucket the photos live in, and where the photo job runs from.
  media: MediaBucket;
  // The ID document pipeline's three, local all (spec §4.2): the OCR sidecar,
  // the in-process blur and the vault of the ID fields.
  ocr: Ocr;
  redactor: ImageRedactor;
  vault: IdVault;
  background: Pick<Background, "run">;
  // The AI ports, passed explicitly: Claude's object describer (spec §4.3,
  // reached through the remote photo guard only) and the local embedder, and
  // the day's cap of Claude calls (spec §5.5).
  describer: ObjectDescriber;
  embedder: Embedder;
  claudeDailyCap: number;
  // How a text search puts its matches in order, passed explicitly.
  ranker: ListingRanker;
  // Web Push (spec §5.6), passed explicitly, and what an e-mail copy needs: the
  // address mails leave from and the UI's base URL its links start with.
  push: PushSender;
  mail: { from: string; uiUrl: string };
}

// The notifications module's services: the three an account reads and writes,
// and the one door the later slices call to tell an account something.
function notificationsServices(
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

// The services of one request, wired to each other and to their ports.
// Nothing built here outlives the request.
export function services(deps: ServiceDeps & { viewer: Viewer | null }) {
  const { viewer, ...rest } = deps;
  const mongo = viewer ? rest.mongo.as(viewer.id) : rest.mongo;
  const relations = new OrganisationRelations(rest.auth);
  const countries = new CountriesService(mongo);
  const categories = new CategoriesService(mongo);
  const pause = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));
  const documents = new IdDocumentsService({
    bucket: rest.media,
    ocr: rest.ocr,
    redactor: rest.redactor,
    vault: rest.vault,
    countries,
    now: rest.now,
    pause,
  });
  const photos = new PhotosService(mongo, rest.media, documents, pause);
  // The embedding job runs after a listing's photo job (listings.service.ts),
  // and reads the listing it embeds: the closure is called after both exist.
  // The matching job follows it: both settle after a publish and each edit,
  // and neither throws at the listing's author.
  const indexing = {
    index: async (id: string) => {
      await embeddings.index(id);
      await matching.run(id);
    },
  };
  const listings = new ListingsService(mongo, {
    countries,
    categories,
    photos,
    now: rest.now,
    background: rest.background,
    indexing,
  });
  const embeddings = new EmbeddingsService({
    embedder: rest.embedder,
    listings,
    vectors: new ListingEmbeddings(mongo),
    pause,
  });
  const notifications = notificationsServices(mongo, rest, (id) =>
    listings.find(id.toHexString()),
  );
  const matchingSettings = new MatchingSettingsService(mongo, rest.now);
  const matches = new MatchesService(mongo, rest.now);
  const alertChecks = new AlertChecksService(mongo, {
    notifier: notifications.notifier,
    now: rest.now,
  });
  const matching = new MatchingService(mongo, {
    listings,
    settings: matchingSettings,
    matches,
    notifier: notifications.notifier,
    alerts: alertChecks,
  });
  const remotePhotos = new RemotePhotoGuard({
    ocr: rest.ocr,
    categories,
    countries,
    idPhoto: (key) => listings.isIdPhoto(key),
    now: rest.now,
  });
  return {
    ...notifications,
    matches,
    matching,
    matchingSettings,
    alerts: new AlertsService(mongo, rest.vault),
    countries,
    categories,
    photos,
    listings,
    // The gate of every call that would send a photo off the VPS: an ID
    // document's never passes, and the object describer is behind it.
    remotePhotos,
    suggestions: new SuggestionsService({
      guard: remotePhotos,
      describer: rest.describer,
      usage: new UsageService(mongo, {
        now: rest.now,
        dailyCap: rest.claudeDailyCap,
      }),
      photos,
      categories,
    }),
    search: new SearchService(mongo, { now: rest.now, ranker: rest.ranker }),
    map: new MapService(mongo, { now: rest.now }),
    safePlaces: new SafePlacesService(mongo, countries),
    geocoding: new GeocodingService(rest.geocoder),
    accounts: new AccountsService(rest.auth),
    signIn: new SignInService(rest.auth, {
      sms: rest.sms,
      background: rest.background,
      now: rest.now,
    }),
    profile: new ProfileService(rest.auth),
    organisations: new OrganisationsService(mongo, rest.auth, relations),
    members: new MembersService(mongo, relations, rest.now),
  };
}

export type Services = ReturnType<typeof services>;
