import { operatorsGrant } from "@softistx/alxia-operators";
import { serverAuth } from "@/config/auth";
import { mongo } from "@/config/db";
import { env } from "@/config/env";
import { createPlatformOperators } from "@/config/operators";
import { mailerFromEnv } from "@/mail/from-env";
import { identityDirectory } from "@/modules/accounts";
import { clavixIssuer } from "@/shared/clavix-issuer";

// `bun run operators:grant --email <address> [--role owner|admin|viewer]`: the
// account holding this verified address becomes a platform operator (`owner`
// by default), or takes that role. It is how the first operator, the platform
// admin's account, comes to be; it sends no mail. Exit 0 done, 1 refused, 2
// bad arguments.
try {
  const auth = serverAuth();
  const { mailer, from } = mailerFromEnv(env);
  const { operators, log } = createPlatformOperators({
    mongo,
    issuer: clavixIssuer(),
    mailer,
    from,
    uiUrl: env.UI_URL,
    // A grant names no inviter: no name is read.
    identity: identityDirectory({
      read: async () => null,
      now: Date.now,
    }),
    background: auth.background,
    now: () => new Date(),
  });
  await operators.prepare();
  await log.prepare();
  process.exitCode = await operatorsGrant(Bun.argv.slice(2), {
    operators,
    print: console.log,
  });
  await auth.background.settled();
} finally {
  await mongo.close();
}
