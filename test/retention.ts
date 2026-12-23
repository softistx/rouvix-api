import { mongo } from "@/config/db";
import { retentionServices } from "@/modules/service-parts";
import { SYSTEM_ACTOR } from "@/shared/actors";
import type { AuthApp } from "~/auth";
import { cameroon } from "~/countries";
import type { listingsAs } from "~/listings";

type Me = Awaited<ReturnType<typeof listingsAs>>;

// The retention runner as the jobs build it (the system actor's mongo, the
// kit's ports and clock), over the services of `me`'s request. `lines` holds
// what the runs logged.
export function retentionOf(kit: AuthApp, me: Me) {
  const lines: string[] = [];
  const system = mongo.as(SYSTEM_ACTOR);
  const retention = retentionServices(
    system,
    {
      now: () => new Date(kit.clock.now()),
      media: kit.storage.bucket,
      embedder: kit.ollama.embedder,
      countryDirectory: cameroon,
    },
    me.services,
    (line) => lines.push(line),
  );
  return { retention, lines };
}

// Moves the kit's clock forward by `days`.
export const afterDays = (kit: AuthApp, days: number) =>
  kit.clock.advance(days * 86_400_000);
