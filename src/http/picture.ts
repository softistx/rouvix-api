import type { BaseContext } from "@softistx/alxia";
import { clavixEnv } from "@softistx/alxia-clavix/env";
import type { ClavixMachine } from "@softistx/alxia-clavix/machine";
import {
  type ClavixPictureContextArgs,
  type ClavixPictureHandler,
  clavixPictureHandler,
} from "@softistx/alxia-clavix/picture";
import type { Access, Viewer } from "../auth/access";
import { isSuspended } from "../auth/guards";

// What the picture handler reads: whether this request may see the picture of
// the account it asks for. Each route states its own rule.
export type PictureContext = BaseContext & {
  mayView: (accountId: string) => boolean | Promise<boolean>;
};

// Who may see the picture of the account `accountId` names: the account
// itself, and a moderator or platform admin who is not suspended (they are
// shown its name). Anyone else, or nobody signed in, gets a 404 like a
// missing picture.
export async function mayViewPicture(
  access: Pick<Access, "isModerator">,
  viewer: Viewer | null,
  accountId: string,
) {
  if (viewer === null) return false;
  if (viewer.id === accountId) return true;
  return !isSuspended(viewer) && (await access.isModerator(viewer));
}

// The shared picture handler, built on first use so the Clavix environment is
// read at the first request, never at import.
export function lazyPictureHandler(
  machine: Pick<ClavixMachine, "user">,
  options: { issuer?: string; fetch?: typeof fetch } = {},
): ClavixPictureHandler<PictureContext> {
  let handler: ClavixPictureHandler<PictureContext> | undefined;
  return (
    request: Request,
    accountId: string,
    ...context: ClavixPictureContextArgs<PictureContext>
  ) => {
    handler ??= clavixPictureHandler<PictureContext>({
      machine,
      issuer: options.issuer ?? clavixEnv({ resource: true }).issuer,
      authorize: (_request, id, { mayView }) => mayView(id),
      ...(options.fetch && { fetch: options.fetch }),
    });
    return handler(request, accountId, ...context);
  };
}
