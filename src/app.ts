import { health } from "@softistx/alxia";
import type { ClavixMachine } from "@softistx/alxia-clavix/machine";
import { graphql } from "@softistx/alxia-graphql";
import type { MediaBucket } from "@softistx/alxia-media";
import type { Mailer } from "@softistx/mail";
import type { PushOptions } from "@softistx/notify";
import { janusAccess } from "./auth/access";
import type { Auth } from "./auth/auth";
import { serverDescriber, serverEmbedder } from "./config/ai";
import { serverAuth } from "./config/auth";
import {
  clavixMachineOf,
  clavixProfileOf,
  clavixViewer,
} from "./config/clavix";
import { serverClavixWebhooks, type Webhooks } from "./config/clavix-webhooks";
import { serverCountries } from "./config/countries";
import { mongo } from "./config/db";
import { env } from "./config/env";
import { serverGeocoder } from "./config/geocoder";
import {
  serverIdVault,
  serverOcr,
  serverRedactor,
} from "./config/id-documents";
import { serverMedia } from "./config/media";
import { notifyWorkers, serverNotify } from "./config/notify";
import { serverPush } from "./config/push";
import { redis } from "./config/redis";
import { serverSms } from "./config/sms";
import { serverThrottle } from "./config/throttle";
import { serverTranslation } from "./config/translation";
import type { ObjectDescriber } from "./describer";
import type { Embedder } from "./embedder";
import type { Geocoder } from "./geocoder";
import { type BaseOptions, createBase } from "./http/context";
import { graphqlOptions, type ReportUnexpected } from "./http/graphql-endpoint";
import { mediaApp } from "./http/media";
import { noStoreMiddleware } from "./http/no-store";
import { lazyPictureHandler } from "./http/picture";
import { mailerFromEnv } from "./mail/from-env";
import { type IdentityDirectory, identityDirectory } from "./modules/accounts";
import { embeddingRanker } from "./modules/ai";
import {
  type CountryDirectory,
  labelTranslation,
  startLabelWorker,
  type TranslationParts,
} from "./modules/config";
import { ListingEmbeddings } from "./modules/listings";
import { AuditLog, ReportEvidenceService } from "./modules/moderation";
import type { Notifier } from "./modules/notifications";
import { type ListingRanker, textRanker } from "./modules/search";
import { retentionStarter } from "./modules/server-retention";
import { cataloguesLoaded } from "./modules/translations";
import type { Ocr } from "./ocr";
import type { ImageRedactor } from "./redactor";
import { clavixIssuer } from "./shared/clavix-issuer";
import type { Now } from "./shared/dates";
import type { SmsSender } from "./sms";
import { organisationDirectory } from "./tenancy";
import type { IdVault } from "./vault";

export type AppOptions = Partial<Omit<BaseOptions, "trusted">> & {
  auth?: Auth;
  sms?: SmsSender;
  geocoder?: Geocoder;
  ranker?: ListingRanker;
  describer?: ObjectDescriber;
  embedder?: Embedder;
  claudeDailyCap?: number;
  media?: MediaBucket;
  ocr?: Ocr;
  redactor?: ImageRedactor;
  vault?: IdVault;
  mailer?: Mailer;
  push?: PushOptions;
  // The notify service; a spec gives its own, with its own dispatcher.
  notify?: Notifier;
  catalogues?: () => boolean;
  now?: Now;
  onUnexpected?: ReportUnexpected;
  // Clavix's user webhooks; a spec gives its own secret and stores.
  webhooks?: Webhooks;
  // The machine client, issuer and fetch behind `GET /media/accounts/:accountId/picture`;
  // a spec gives its own.
  picture?: {
    machine: Pick<ClavixMachine, "user">;
    issuer: string;
    fetch?: typeof fetch;
  };
  // The people's names and photos, read live from Clavix (cached 5 minutes);
  // a spec gives its own, shared with its webhook plugin.
  identity?: IdentityDirectory;
  // The countries by dial code, read from the `countries` collection.
  countries?: CountryDirectory;
  // What translates the category and country labels; a spec gives fakes.
  translation?: TranslationParts;
};

// The app's entry point, where the ports are defaulted to the server's own
// (Clavix for the viewer, janus's relations for its access, the SMS adapter and the mailer chosen
// by the environment, the local OCR, blur and vault of the ID documents, Claude's
// describer and the local embedder) so a
// spec injects only what it fakes. Everything below receives them explicitly.
export function createApp(options: AppOptions = {}) {
  const auth = options.auth ?? serverAuth();
  const sms = options.sms ?? serverSms();
  const geocoder = options.geocoder ?? serverGeocoder();
  const embedder = options.embedder ?? serverEmbedder();
  const describer = options.describer ?? serverDescriber();
  const ranker =
    options.ranker ??
    embeddingRanker({
      embedder,
      vectorsOf: (ids, model) => new ListingEmbeddings(mongo).of(ids, model),
      fallback: textRanker,
    });
  const media = options.media ?? serverMedia;
  const ocr = options.ocr ?? serverOcr();
  const redactor = options.redactor ?? serverRedactor();
  const vault = options.vault ?? serverIdVault();
  const { mailer, from } = mailerFromEnv(env, options.mailer);
  const cataloguesReady = options.catalogues ?? cataloguesLoaded;
  const now = options.now ?? (() => new Date());
  const access = options.access ?? janusAccess(auth);
  // The viewer is the account of a Clavix access token; a spec's own
  // `resolveViewer` takes its place.
  const machine = clavixMachineOf();
  const profileOf = clavixProfileOf(machine);
  const identity =
    options.identity ?? identityDirectory({ read: profileOf, now: Date.now });
  const countries = options.countries ?? serverCountries();
  const clavix =
    options.clavix ??
    (options.resolveViewer
      ? undefined
      : clavixViewer(auth, profileOf, countries));
  const audit = new AuditLog(mongo, now);
  const translation = labelTranslation({
    ...(options.translation ?? serverTranslation()),
    now,
  });
  const issuer = clavixIssuer();
  const notify =
    options.notify ??
    serverNotify({
      mongo,
      accounts: auth.accounts,
      redis,
      push: options.push ?? serverPush,
      mailer,
      from,
      uiUrl: env.UI_URL,
      issuer,
      background: auth.background,
      now,
    });
  const deps = {
    mongo,
    auth,
    sms,
    mailer,
    notify,
    issuer,
    mail: { from, uiUrl: env.UI_URL },
    identity,
    countryDirectory: countries,
    geocoder,
    media,
    ocr,
    redactor,
    vault,
    ranker,
    describer,
    embedder,
    claudeDailyCap: options.claudeDailyCap ?? env.CLAUDE_DAILY_CAP,
    audit,
    now,
    translation,
  };
  const worker = retentionStarter(redis, {
    ...deps,
    background: auth.background,
  });
  let retention: ReturnType<NonNullable<typeof worker>> | undefined;
  let labels: ReturnType<typeof startLabelWorker>;
  let deliveries: ReturnType<typeof notifyWorkers> | undefined;
  return createBase({
    ...(clavix && { clavix }),
    ...(options.resolveViewer && { resolveViewer: options.resolveViewer }),
    access,
    organisations: options.organisations ?? organisationDirectory(mongo),
    throttle: options.throttle ?? serverThrottle(),
    trusted: env.TRUSTED_PROXIES,
    proxySecret: options.proxySecret ?? env.PROXY_SECRET,
  })
    .plugin(probes(cataloguesReady, clavix?.ready))
    .plugin(options.webhooks ?? serverClavixWebhooks(auth, identity))
    .use("/graphql", noStoreMiddleware)
    .plugin((app) => graphql(app, graphqlOptions(deps, options.onUnexpected)))
    .plugin(
      mediaApp(
        {
          mongo,
          access,
          now,
          audit,
          evidence: new ReportEvidenceService(mongo, access),
          picture: lazyPictureHandler(
            options.picture?.machine ?? machine,
            options.picture,
          ),
        },
        media,
      ),
    )
    .onStart(() => {
      void countries.refresh();
      retention = worker?.();
      labels = startLabelWorker(mongo, translation);
      if (redis && !options.notify) deliveries = notifyWorkers(redis, notify);
    })
    .onStop(async () => {
      await retention?.close();
      await translation.settled();
      await labels?.close();
      await deliveries?.stop({ grace: "10s" });
      await mongo.close();
      await redis?.close();
    });
}

// /health says the process is up; /ready says it can serve: MongoDB answers a
// ping within a second, Redis too where it is configured, and the catalogues
// have loaded. 503 until then.
function probes(
  cataloguesReady: () => boolean,
  clavixReady: (() => Promise<boolean>) | undefined,
) {
  return health({
    checks: {
      mongo: async () =>
        Object.values(await mongo.ping({ timeoutMS: 1_000 })).every(
          (result) => result.ok,
        ),
      redis: async () =>
        redis === undefined || (await redis.ping({ timeoutMs: 1_000 })).ok,
      catalogues: async () => cataloguesReady(),
      clavix: async () => clavixReady === undefined || (await clavixReady()),
    },
  });
}

export const app = createApp();

export type App = typeof app;
