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
import { EmbeddingsService } from "./ai";
import {
  CategoriesService,
  CountriesService,
  GeocodingService,
  SafePlacesService,
} from "./config";
import { ListingEmbeddings, ListingsService } from "./listings";
import {
  MembersService,
  OrganisationRelations,
  OrganisationsService,
} from "./organisations";
import { type ListingRanker, MapService, SearchService } from "./search";
import {
  claimsServices,
  conversationsServices,
  handoversServices,
  matchingServices,
  notificationsServices,
  photoServices,
  suggestionServices,
} from "./service-parts";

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
  const photos = photoServices(mongo, rest, countries, pause);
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
    claims: { settle: (id) => claims.settle(id) },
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
  const conversations = conversationsServices(
    mongo,
    rest,
    notifications.notifier,
  );
  const claims = claimsServices(
    mongo,
    rest,
    listings,
    notifications.notifier,
    conversations,
  );
  const { matches, matching, matchingSettings, alerts } = matchingServices(
    mongo,
    rest,
    listings,
    notifications.notifier,
  );
  const safePlaces = new SafePlacesService(mongo, countries);
  const { handovers, reviews } = handoversServices(mongo, rest, {
    safePlaces,
    listings,
    matches,
    notifier: notifications.notifier,
  });
  const { remotePhotos, suggestions } = suggestionServices(mongo, rest, {
    countries,
    categories,
    photos,
    listings,
  });
  return {
    ...notifications,
    matches,
    matching,
    matchingSettings,
    alerts,
    claims,
    conversations,
    handovers,
    reviews,
    countries,
    categories,
    photos,
    listings,
    remotePhotos,
    suggestions,
    search: new SearchService(mongo, { now: rest.now, ranker: rest.ranker }),
    map: new MapService(mongo, { now: rest.now }),
    safePlaces,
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
