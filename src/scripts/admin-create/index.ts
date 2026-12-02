import { serverAuth } from "@/config/auth";
import { mongo } from "@/config/db";
import { AccountsService } from "@/modules/accounts";
import { adminCreate } from "./run";

// `bun run admin:create <phone>`: makes the first platform admin, who then
// signs in with a code sent to that phone like anybody; this only makes the
// account and its role. Exit 0 done, 1 refused, 2 bad arguments.
try {
  const accounts = new AccountsService(serverAuth());
  process.exitCode = await adminCreate(Bun.argv.slice(2), accounts);
} finally {
  await mongo.close();
}
