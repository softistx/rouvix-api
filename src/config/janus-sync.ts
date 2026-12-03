import { syncMongoAdapter } from "@softistx/janus-mongo";
import type { Db } from "mongodb";

// janus's collections: only its relations are in use (platform and
// organisation roles; identity is Clavix's), the validators and indexes
// nothing else creates. Development and tests run it at boot,
// production runs `bun run db:sync`.
export const syncJanus = (db: Db) => syncMongoAdapter(db);
