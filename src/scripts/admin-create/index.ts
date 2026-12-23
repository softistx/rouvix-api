import { clavixEnv } from "@softistx/alxia-clavix/env";
import { clavixMachine } from "@softistx/alxia-clavix/machine";
import { serverAuth } from "@/config/auth";
import { serverCountries } from "@/config/countries";
import { mongo } from "@/config/db";
import { AccountsService } from "@/modules/accounts";
import { adminCreate } from "./run";

// `bun run admin:create <email>`: makes (or finds) the Clavix user of that
// address through the machine client, makes its profile row and names it the
// platform's admin; the person signs in with Clavix as usual (its own link to
// set a password or a provider). Exit 0 done, 1 refused, 2 bad arguments.
try {
  const accounts = new AccountsService(serverAuth(), serverCountries());
  const machine = clavixMachine.fromEnv(clavixEnv({ resource: true }));
  process.exitCode = await adminCreate(Bun.argv.slice(2), accounts, machine);
} finally {
  await mongo.close();
}
