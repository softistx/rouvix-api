import type { AppRedis } from "@/config/redis";
import { SYSTEM_ACTOR } from "@/shared/actors";
import { startRetention } from "./retention";
import { retentionServices } from "./service-parts";
import { type ServiceDeps, services } from "./services";

// What starts the retention jobs of the server. They run on a redis queue
// worker, so only where redis is configured (`undefined` otherwise); the
// system actor stamps their writes.
export function retentionStarter(
  redis: Pick<AppRedis, "client"> | undefined,
  deps: ServiceDeps,
) {
  if (redis === undefined) return undefined;
  const mongo = deps.mongo.as(SYSTEM_ACTOR);
  return () => {
    const system = { ...deps, mongo };
    return startRetention(
      redis,
      retentionServices(
        mongo,
        system,
        services({ ...system, viewer: null }),
        console.log,
      ),
    );
  };
}
