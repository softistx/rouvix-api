import { health } from "@softistx/alxia";
import { graphql } from "@softistx/alxia-graphql";
import { appLifecycle } from "./config/app-lifecycle";
import { type AppOptions, appPorts } from "./config/app-ports";
import { serverClavixWebhooks } from "./config/clavix-webhooks";
import { mongo } from "./config/db";
import { env } from "./config/env";
import { redis } from "./config/redis";
import { serverThrottle } from "./config/throttle";
import { createBase } from "./http/context";
import { graphqlOptions } from "./http/graphql-endpoint";
import { mediaApp } from "./http/media";
import { noStoreMiddleware } from "./http/no-store";
import { lazyPictureHandler } from "./http/picture";
import { ReportEvidenceService } from "./modules/moderation";
import { cataloguesLoaded } from "./modules/translations";
import { organisationDirectory } from "./tenancy";

// The app's entry point, where the ports are defaulted to the server's own
// (`appPorts`) so a spec injects only what it fakes. Everything below receives
// them explicitly.
export function createApp(options: AppOptions = {}) {
  const ports = appPorts(options);
  const { deps, access, machine, clavix } = ports;
  const { auth, identity, now, audit, media } = deps;
  const lifecycle = appLifecycle(ports, {
    ownNotify: options.notify !== undefined,
  });
  const organisations = options.organisations ?? organisationDirectory(mongo);
  return createBase({
    ...(clavix && { clavix }),
    ...(options.resolveViewer && { resolveViewer: options.resolveViewer }),
    access,
    organisations,
    throttle: options.throttle ?? serverThrottle(),
    trusted: env.TRUSTED_PROXIES,
    proxySecret: options.proxySecret ?? env.PROXY_SECRET,
  })
    .plugin(probes(options.catalogues ?? cataloguesLoaded, clavix?.ready))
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
          pictures: {
            handler: lazyPictureHandler(
              options.picture?.machine ?? machine,
              options.picture,
            ),
            organisations,
            platform: deps.platform,
            issuer: deps.issuer,
          },
        },
        media,
      ),
    )
    .onStart(lifecycle.start)
    .onStop(lifecycle.stop);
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
