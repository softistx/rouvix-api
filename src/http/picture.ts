import { clavixEnv } from "@softistx/alxia-clavix/env";
import type { ClavixMachine } from "@softistx/alxia-clavix/machine";
import { clavixPictureHandler } from "@softistx/alxia-clavix/picture";
import type { Viewer } from "../auth/access";

export type PictureAuthorize = (request: Request, accountId: string) => boolean;

// Who may see whose Clavix picture: only the signed-in caller, their own
// (the rule of the former `/media/avatar/:key`). Anyone else, or nobody
// signed in, gets a 404 like a missing picture.
export const mayViewPicture = (
  viewer: Pick<Viewer, "id"> | null,
  accountId: string,
) => viewer !== null && viewer.id === accountId;

// The viewer the `/media` middleware resolved, remembered per request so that
// the shared route's `authorize(request, accountId)` can read it.
export function pictureAuthorizer() {
  const viewers = new WeakMap<Request, Pick<Viewer, "id"> | null>();
  return {
    remember: (request: Request, viewer: Pick<Viewer, "id"> | null) => {
      viewers.set(request, viewer);
    },
    authorize: (request: Request, accountId: string) =>
      mayViewPicture(viewers.get(request) ?? null, accountId),
  };
}

// The shared picture handler, built on first use so the Clavix environment is
// read at the first request, never at import.
export function lazyPictureHandler(
  machine: Pick<ClavixMachine, "user">,
  authorize: PictureAuthorize,
  options: { issuer?: string; fetch?: typeof fetch } = {},
) {
  let handler: ReturnType<typeof clavixPictureHandler> | undefined;
  return (request: Request, accountId: string) => {
    handler ??= clavixPictureHandler({
      machine,
      issuer: options.issuer ?? clavixEnv({ resource: true }).issuer,
      authorize,
      ...(options.fetch && { fetch: options.fetch }),
    });
    return handler(request, accountId);
  };
}
