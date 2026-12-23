import { graphqlClient } from "@softistx/alxia-graphql/testing";
import { fixedClock } from "@softistx/janus";
import { createMemoryMailer } from "@softistx/mail";
import { createFakePushSender } from "@softistx/notify/testing";
import { createApp } from "@/app";
import { createAuth } from "@/auth/auth";
import type { ProfileOf } from "@/config/clavix";
import { clavixWebhookPlugin } from "@/config/clavix-webhooks";
import { serverCountries } from "@/config/countries";
import { mongo } from "@/config/db";
import { clientHeader } from "@/http/csrf";
import { identityDirectory } from "@/modules/accounts";
import type { TranslationParts } from "@/modules/config";
import { ErasedNotifications } from "@/modules/notifications";
import { localRedactor } from "@/redactor";
import { clavixIssuer } from "@/shared/clavix-issuer";
import type { Throttle } from "@/throttle";
import { ephemeralIdVault } from "@/vault";
import { fakeClaude, fakeOllama } from "~/ai";
import { memoryBucket } from "~/bucket";
import { testResource, webhookSecret } from "~/clavix";
import { fakeGeocoder } from "~/geocoder";
import { fakeOcr } from "~/ocr";
import { memorySmsSender } from "~/sms";

// The app with the REAL accounts and relations, its stores in the test
// database, and a Clavix resource server over a local issuer (test/clavix.ts):
// a memory mailer and SMS sender whose outboxes a spec reads, a fixed clock it
// moves; the fake OCR (it reads no word
// unless told), the real in-process blur and a vault of its own key. Each call
// builds its own, so a spec moving its clock moves no other's.
export function authApp(
  options: {
    throttle?: Throttle;
    // Clavix's profile of a sub, as the machine client reads it (webhooks).
    profileOf?: ProfileOf;
    // Reads the Clavix picture of `GET /media/accounts/:accountId/picture`.
    readPicture?: typeof fetch;
    // The labels' translation, off by default.
    translation?: TranslationParts;
    // What the `user.deleted` webhook erases of the notifications.
    notifications?: Pick<ErasedNotifications, "erase">;
  } = {},
) {
  const clock = fixedClock(Date.now());
  const mailer = createMemoryMailer();
  const sms = memorySmsSender();
  const push = createFakePushSender({
    keys: { kid: "spec-key", publicKey: "BPublicKeyForSpecs" },
  });
  const geocoder = fakeGeocoder();
  const storage = memoryBucket();
  const ocr = fakeOcr();
  const claude = fakeClaude();
  const ollama = fakeOllama();
  const redactor = localRedactor();
  const vault = ephemeralIdVault();
  const auth = createAuth({ db: mongo.db, clock });
  // The names the specs give their people, as Clavix would hold them
  // (`signedIn`, `accountOf`); a spec's own `profileOf` takes their place.
  const names = new Map<string, string>();
  const identity = identityDirectory({
    read:
      options.profileOf ??
      (async (sub) => {
        const name = names.get(sub);
        return name === undefined ? null : { name };
      }),
    now: Date.now,
  });
  const countries = serverCountries();
  const app = createApp({
    auth,
    identity,
    countries,
    clavix: testResource(auth, undefined, countries),
    webhooks: clavixWebhookPlugin(auth, {
      secret: webhookSecret,
      identity,
      notifications:
        options.notifications ??
        new ErasedNotifications(mongo.db, clavixIssuer()),
    }),
    sms,
    mailer,
    push,
    geocoder,
    media: storage.bucket,
    ocr,
    redactor,
    vault,
    describer: claude.describer,
    embedder: ollama.embedder,
    translation: options.translation ?? {
      translator: undefined,
      queue: undefined,
      monthlyCap: 1_000_000,
    },
    ...(options.throttle && { throttle: options.throttle }),
    ...(options.readPicture && {
      picture: {
        machine: {
          user: async (input) => {
            const id = "id" in input ? input.id : "";
            const profile = options.profileOf
              ? await options.profileOf(id)
              : null;
            return profile === null || !options.profileOf
              ? null
              : ({ ...profile, id } as never);
          },
        },
        issuer: "https://clavix.test",
        fetch: options.readPicture,
      },
    }),
    now: () => new Date(clock.now()),
  });
  // A client sending the access `token` as a bearer, and `language` as
  // accept-language (French without one); anonymous without a token. It sends
  // x-rouvix-client, as every client must (src/http/csrf.ts).
  const client = (token?: string | null, language?: string) =>
    graphqlClient(app, {
      headers: {
        [clientHeader]: "spec",
        ...(token && { authorization: `Bearer ${token}` }),
        ...(language && { "accept-language": language }),
      },
    });
  return {
    auth,
    identity,
    names,
    app,
    mailer,
    sms,
    push,
    geocoder,
    storage,
    ocr,
    claude,
    ollama,
    redactor,
    vault,
    clock,
    client,
  };
}

export type AuthApp = ReturnType<typeof authApp>;
