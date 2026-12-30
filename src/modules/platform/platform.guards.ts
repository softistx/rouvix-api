import {
  OperatorError,
  type Operators,
  type Permission,
} from "@softistx/alxia-operators";
import { requireUser } from "@/auth/guards";
import type { Context } from "@/http/context";
import { tooMany } from "@/throttle/throttle.errors";
import {
  notOperator,
  operatorForbidden,
  platformRefusal,
  signInAgain,
} from "./platform.errors";
import { isFresh } from "./platform.rules";

type GuardContext = Pick<Context, "viewer" | "services">;

// What every platform operation calls first: `requireUser`'s refusals, then
// 404 `platform.errors.not-found` for an account that is no operator, then
// 403 `platform.errors.forbidden` for a role that does not allow it. Being a
// moderator or the platform's `admin` account role gives nothing here.
export async function requireOperator(
  ctx: GuardContext,
  permission: Permission,
) {
  const viewer = requireUser(ctx);
  const { console } = ctx.services.platform;
  try {
    const operator = await console.operators.require(
      console.keyOf(viewer.id),
      permission,
    );
    return {
      viewer,
      operator,
      by: {
        actor: console.actorOf(viewer.id),
        role: operator.role,
        accountId: viewer.id,
      },
    };
  } catch (error) {
    if (!(error instanceof OperatorError && error.code === "FORBIDDEN")) {
      throw platformRefusal(error);
    }
    throw error.reason === "not-operator" ? notOperator() : operatorForbidden();
  }
}

// The account whose photo an operator is shown for the operator `operatorId`:
// null for an account that is no operator (whatever its role elsewhere), and
// for an id that names none.
export async function operatorAccountOf(
  platform: {
    operators: Pick<Operators, "roleOf" | "list">;
    issuer: string;
  },
  viewer: { id: string },
  operatorId: string,
): Promise<string | null> {
  const { operators, issuer } = platform;
  const role = await operators.roleOf({ issuer, subject: viewer.id });
  if (role === null) return null;
  const found = (await operators.list()).find((one) => one.id === operatorId);
  return found?.issuer === issuer ? found.subject : null;
}

// A change to the operators: an owner who signed in within the last minutes
// (403 `platform.errors.sign-in-again`).
export async function requireFreshManager(
  ctx: GuardContext & Pick<Context, "services">,
  now: Date,
) {
  const caller = await requireOperator(ctx, "manage");
  if (!isFresh(caller.viewer.authenticatedAt, now)) throw signInAgain();
  return caller;
}

// An invitation an operator sends (to an operator, or again to an
// organisation's first administrator) mails an address the caller chose:
// counted as an organisation's invitations are.
export async function throttleOperatorInvitation(
  ctx: Pick<Context, "throttle">,
  accountId: string,
) {
  const verdict = await ctx.throttle.take("invitation-write", accountId);
  if (!verdict.allowed) throw tooMany(verdict.retryAfter);
}
