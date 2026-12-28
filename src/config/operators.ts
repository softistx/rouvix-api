import {
  createOperators,
  createPlatformLog,
  type InvitationMessage,
} from "@softistx/alxia-operators";
import type { Address, Mailer } from "@softistx/mail";
import type { IdentityDirectory } from "@/modules/accounts";
import {
  operatorAccounts,
  operatorInvitationMail,
  type PlatformOperators,
} from "@/modules/platform";
import type { Background } from "@/shared/background";
import type { Now } from "@/shared/dates";
import type { AppMongo } from "./db";

export interface PlatformOperatorsDeps {
  mongo: AppMongo;
  issuer: string;
  mailer: Mailer;
  from: Address;
  uiUrl: string;
  identity: IdentityDirectory;
  background: Pick<Background, "run">;
  now: Now;
}

// The platform's operators over the app's own database, and the log of what
// they do (@softistx/alxia-operators). Only src/app.ts builds them.
export function createPlatformOperators(
  deps: PlatformOperatorsDeps,
): PlatformOperators {
  const { mongo, issuer, background, now } = deps;
  const db = mongo.db;
  const log = createPlatformLog({ db, clock: now });
  const operators = createOperators({
    client: mongo.clients.default,
    db,
    audit: log,
    accounts: operatorAccounts(mongo, issuer),
    mail: {
      invitation: (message) => sendInvitation(deps, message),
      failed: ({ invitationId, error }) => {
        console.error(
          `rouvix-api: operator invitation ${invitationId} not mailed (${error})`,
        );
      },
    },
    background: (task) => background.run("operator invitation mail", task),
    clock: now,
  });
  return { operators, log };
}

// A deployment's step (src/scripts/db-sync.ts): the operators' and the log's
// collections, synced under the role that may change a validator. Preparing
// reads no account and sends nothing, so those ports refuse.
export async function preparePlatform(mongo: AppMongo): Promise<void> {
  const db = mongo.db;
  const clock = () => new Date();
  const operators = createOperators({
    client: mongo.clients.default,
    db,
    audit: createPlatformLog({ db, clock }),
    accounts: { active: async () => false, findByEmail: async () => null },
    mail: { invitation: async () => {}, failed: () => {} },
    background: () => {},
    clock,
  });
  await operators.prepare();
}

// In the invitee's language when the address is an account's, else French. An
// SMTP error may quote the recipient, so only its name goes further.
async function sendInvitation(
  deps: PlatformOperatorsDeps,
  message: InvitationMessage,
) {
  const account = await deps.mongo.db.accounts.findFirst({
    email: message.email,
  });
  const inviter = await deps.identity.of(message.inviter.subject);
  try {
    await deps.mailer.send({
      from: deps.from,
      to: message.email,
      ...operatorInvitationMail({
        inviter: inviter.name ?? null,
        role: message.role,
        token: message.token,
        expiresAt: message.expiresAt,
        uiUrl: deps.uiUrl,
        language: account?.locale ?? "fr",
      }),
      idempotencyKey: `operator-invitation-${message.invitationId}-${message.expiresAt.getTime()}`,
    });
  } catch (error) {
    const failure = new Error("the mail could not be sent");
    if (error instanceof Error) failure.name = error.name;
    throw failure;
  }
}
