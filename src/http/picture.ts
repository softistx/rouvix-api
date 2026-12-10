import type { BaseContext } from "@softistx/alxia";
import { clavixEnv } from "@softistx/alxia-clavix/env";
import type { ClavixMachine } from "@softistx/alxia-clavix/machine";
import {
  type ClavixPictureContextArgs,
  type ClavixPictureHandler,
  clavixPictureHandler,
} from "@softistx/alxia-clavix/picture";
import type { Viewer } from "../auth/access";

// What the picture route reads: the viewer the `/media` middleware resolved.
export type PictureContext = BaseContext & {
  viewer: Pick<Viewer, "id"> | null;
};

// Who may see whose Clavix picture: only the signed-in caller, their own
// (the rule of the former `/media/avatar/:key`). Anyone else, or nobody
// signed in, gets a 404 like a missing picture.
export const mayViewPicture = (
  viewer: Pick<Viewer, "id"> | null,
  accountId: string,
) => viewer !== null && viewer.id === accountId;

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
      authorize: (_request, id, { viewer }) => mayViewPicture(viewer, id),
      ...(options.fetch && { fetch: options.fetch }),
    });
    return handler(request, accountId, ...context);
  };
}
