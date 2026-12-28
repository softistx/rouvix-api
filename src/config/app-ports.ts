import type { ClavixMachine } from "@softistx/alxia-clavix/machine";
import type { MediaBucket } from "@softistx/alxia-media";
import type { Mailer } from "@softistx/mail";
import type { PushOptions } from "@softistx/notify";
import { janusAccess } from "@/auth/access";
import type { Auth } from "@/auth/auth";
import type { ObjectDescriber } from "@/describer";
import type { Embedder } from "@/embedder";
import type { Geocoder } from "@/geocoder";
import type { BaseOptions } from "@/http/context";
import type { ReportUnexpected } from "@/http/graphql-endpoint";
import { mailerFromEnv } from "@/mail/from-env";
import { type IdentityDirectory, identityDirectory } from "@/modules/accounts";
import { embeddingRanker } from "@/modules/ai";
import {
  type CountryDirectory,
  labelTranslation,
  type TranslationParts,
} from "@/modules/config";
import { ListingEmbeddings } from "@/modules/listings";
import { AuditLog } from "@/modules/moderation";
import type { Notifier } from "@/modules/notifications";
import { type ListingRanker, textRanker } from "@/modules/search";
import type { Ocr } from "@/ocr";
import type { ImageRedactor } from "@/redactor";
import { clavixIssuer } from "@/shared/clavix-issuer";
import type { Now } from "@/shared/dates";
import type { SmsSender } from "@/sms";
import type { IdVault } from "@/vault";
import { serverDescriber, serverEmbedder } from "./ai";
import { serverAuth } from "./auth";
import { clavixMachineOf, clavixProfileOf, clavixViewer } from "./clavix";
import type { Webhooks } from "./clavix-webhooks";
import { serverCountries } from "./countries";
import { mongo } from "./db";
import { env } from "./env";
import { serverGeocoder } from "./geocoder";
import { serverIdVault, serverOcr, serverRedactor } from "./id-documents";
import { serverMedia } from "./media";
import { serverNotify } from "./notify";
import { createPlatformOperators } from "./operators";
import { serverPush } from "./push";
import { redis } from "./redis";
import { serverSms } from "./sms";
import { serverTranslation } from "./translation";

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

// The ports of `createApp`, each the spec's own where it gives one, else the
// server's (Clavix for the viewer, janus's relations for its access, the SMS
// adapter and the mailer chosen by the environment, the local OCR, blur and
// vault of the ID documents, Claude's describer and the local embedder). Only
// `createApp` calls it; everything below receives them explicitly.
export function appPorts(options: AppOptions) {
  const auth = options.auth ?? serverAuth();
  const now = options.now ?? (() => new Date());
  const { mailer, from } = mailerFromEnv(env, options.mailer);
  const access = options.access ?? janusAccess(auth);
  const { machine, identity, countries, clavix } = identityPorts(auth, options);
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
    sms: options.sms ?? serverSms(),
    mailer,
    notify,
    issuer,
    mail: { from, uiUrl: env.UI_URL },
    identity,
    countryDirectory: countries,
    geocoder: options.geocoder ?? serverGeocoder(),
    ...documentPorts(options),
    ...searchPorts(options),
    claudeDailyCap: options.claudeDailyCap ?? env.CLAUDE_DAILY_CAP,
    audit: new AuditLog(mongo, now),
    now,
    translation: labelTranslation({
      ...(options.translation ?? serverTranslation()),
      now,
    }),
    platform: createPlatformOperators({
      mongo,
      issuer,
      mailer,
      from,
      uiUrl: env.UI_URL,
      identity,
      background: auth.background,
      now,
    }),
  };
  return { deps, access, machine, clavix };
}

export type AppPorts = ReturnType<typeof appPorts>;

// The viewer is the account of a Clavix access token; a spec's own
// `resolveViewer` takes its place.
function identityPorts(auth: Auth, options: AppOptions) {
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
  return { machine, identity, countries, clavix };
}

// What the listing photos and the ID documents go through.
function documentPorts(options: AppOptions) {
  return {
    media: options.media ?? serverMedia,
    ocr: options.ocr ?? serverOcr(),
    redactor: options.redactor ?? serverRedactor(),
    vault: options.vault ?? serverIdVault(),
  };
}

// Claude's describer, the local embedder and the ranker built on it.
function searchPorts(options: AppOptions) {
  const embedder = options.embedder ?? serverEmbedder();
  return {
    embedder,
    describer: options.describer ?? serverDescriber(),
    ranker:
      options.ranker ??
      embeddingRanker({
        embedder,
        vectorsOf: (ids, model) => new ListingEmbeddings(mongo).of(ids, model),
        fallback: textRanker,
      }),
  };
}
