import type { MediaBucket } from "@softistx/alxia-media";
import type { Address, Mailer } from "@softistx/mail";
import type { Viewer } from "@/auth/access";
import type { Auth } from "@/auth/auth";
import type { AppMongo } from "@/config/db";
import type { ObjectDescriber } from "@/describer";
import type { Embedder } from "@/embedder";
import type { Geocoder } from "@/geocoder";
import type { IdentityDirectory } from "@/modules/accounts";
import type { Notifier } from "@/modules/notifications";
import type { Ocr } from "@/ocr";
import type { ImageRedactor } from "@/redactor";
import type { Background } from "@/shared/background";
import type { Now } from "@/shared/dates";
import type { SmsSender } from "@/sms";
import type { IdVault } from "@/vault";
import {
  CategoriesService,
  CountriesService,
  type CountryDirectory,
  type LabelTranslation,
  SafePlacesService,
  TranslationUsageService,
} from "./config";
import type { AuditLog } from "./moderation";
import type { PlatformOperators } from "./platform";
import type { ListingRanker } from "./search";
import {
  accountServices,
  chatServices,
  claimsServices,
  documentServices,
  listingServices,
  matchingServices,
  moderationServices,
  notificationsServices,
  photoServices,
  platformServices,
  registerServices,
  searchServices,
  suggestionServices,
} from "./service-parts";

export interface ServiceDeps {
  // The database, as the request's viewer writes it (stamped as the actor).
  mongo: AppMongo;
  auth: Pick<Auth, "accounts" | "permissions">;
  now: Now;
  // The one audit log of the process (the media routes write it too).
  audit: AuditLog;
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
  // The notices and their delivery by push and mail (spec §5.6), and Clavix's
  // issuer, which with an account's id names a recipient: passed explicitly.
  notify: Notifier;
  issuer: string;
  // What a mail needs: the address it leaves from and the UI's base URL its
  // links start with.
  mail: { from: Address; uiUrl: string };
  // The people's names and photos, read live from Clavix (cached 5 minutes),
  // passed explicitly: the app stores none.
  identity: IdentityDirectory;
  // The countries by dial code, read from memory; passed explicitly.
  countryDirectory: CountryDirectory;
  // The automatic translation of the category and country labels, passed
  // explicitly: off without a translator and Redis.
  translation: LabelTranslation;
  // The platform's operators and their log (src/config/operators.ts), passed
  // explicitly and never defaulted below src/app.ts.
  platform: PlatformOperators;
}

const pause = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

// The services of one request, wired to each other and to their ports.
// Nothing built here outlives the request.
export function services(deps: ServiceDeps & { viewer: Viewer | null }) {
  const { viewer, ...rest } = deps;
  const mongo = viewer ? rest.mongo.as(viewer.id) : rest.mongo;
  const countries = new CountriesService(
    mongo,
    rest.translation,
    rest.countryDirectory,
  );
  const categories = new CategoriesService(mongo, rest.translation);
  const photos = photoServices(mongo, rest, countries, pause);
  const { listings, embeddings } = listingServices(
    mongo,
    rest,
    {
      countries,
      categories,
      photos,
      claims: () => claims,
      matching: () => matching,
    },
    pause,
  );
  const notifications = notificationsServices(rest, (id) =>
    listings.find(id.toHexString()),
  );
  const safePlaces = new SafePlacesService(mongo, countries);
  const accounts = accountServices(mongo, rest, { safePlaces, listings });
  const moderation = moderationServices(mongo, rest, {
    listings,
    accounts: accounts.accounts,
    organisations: accounts.organisations,
    safePlaces,
    notifier: notifications.notifier,
    messages: {
      messageById: (id) => chat.conversations.messageById(id),
    },
  });
  const chat = chatServices(mongo, rest, {
    accounts: accounts.accounts,
    safePlaces,
    organisations: accounts.organisations,
    listings,
    matches: () => matching.matches,
    register: () => register,
    notifier: notifications.notifier,
    reports: moderation.reports,
    trust: moderation.trust,
  });
  const register = registerServices(mongo, rest, {
    accounts: accounts.accounts,
    organisations: accounts.organisations,
    listings,
    categories,
    claims: () => claims,
    ...chat,
  });
  const claims = claimsServices(
    mongo,
    rest,
    listings,
    notifications.notifier,
    chat.conversations,
    moderation.trust,
  );
  const matching = matchingServices(
    mongo,
    rest,
    listings,
    notifications.notifier,
  );
  const suggestions = suggestionServices(mongo, rest, {
    countries,
    categories,
    photos,
    listings,
  });
  return {
    countryDirectory: rest.countryDirectory,
    ...notifications,
    ...matching,
    embeddings,
    ...chat,
    ...moderation,
    ...suggestions,
    claims,
    register,
    countries,
    categories,
    labelTranslationStatus: () =>
      new TranslationUsageService(mongo).status(rest.translation, rest.now()),
    photos,
    listings,
    ...searchServices(mongo, rest),
    ...documentServices(mongo, rest),
    safePlaces,
    ...accounts,
    // The console's services, over `rest.platform`'s operators and log.
    platform: platformServices(mongo, rest),
    now: rest.now,
  };
}

export type Services = ReturnType<typeof services>;
