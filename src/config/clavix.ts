import {
  type ClavixPrincipal,
  clavixResource,
  memoryDpopReplayStore,
} from "@softistx/alxia-clavix";
import { clavixEnv } from "@softistx/alxia-clavix/env";
import { redisDpopReplayStore } from "@softistx/alxia-redis";
import { type Viewer, viewerOf } from "@/auth/access";
import type { Auth } from "@/auth/auth";
import { redis } from "./redis";

// The Clavix resource server: /graphql and /media read their viewer from a
// Clavix access token (DPoP-bound, sent by rouvix-ui's BFF). A bad environment
// stops the boot, naming every variable (never a value). `sub` is the janus
// user id kept by the import, so the app's `accounts` row is read from it.

// The routes that read a Clavix token: /graphql, and /media and its files.
export const clavixRoutes = (request: Request) => {
  const { pathname } = new URL(request.url);
  return (
    pathname === "/graphql" ||
    pathname === "/media" ||
    pathname.startsWith("/media/")
  );
};

const claimOf = (principal: Pick<ClavixPrincipal, "claims">, name: string) => {
  const value = principal.claims[name];
  return typeof value === "string" && value !== "" ? value : undefined;
};

// The principal's account as the API's viewer. The row of an unknown `sub` is
// made from the token's claims (`email`, `name`, `locale`); a token with no
// `email` for a `sub` the app has never seen is refused (401 `inactive`): there
// is no address to open the account with. `email_verified` is the token's.
export function clavixViewerOf(auth: Pick<Auth, "accounts">) {
  return async (principal: ClavixPrincipal): Promise<Viewer | null> => {
    const email = claimOf(principal, "email");
    const known = await auth.accounts.find(principal.subject);
    if (known === null && email === undefined) return null;
    const name = claimOf(principal, "name");
    const locale = claimOf(principal, "locale")?.startsWith("en") ? "en" : "fr";
    const claimed = principal.claims["email_verified"];
    if (await auth.accounts.isErased(principal.subject)) return null;
    let account =
      known ??
      (await auth.accounts.upsertFromClaims(principal.subject, {
        email: email ?? "",
        name,
        locale,
      }));
    // The address and its proof are the token's together: a changed address
    // never reads as verified under the old one. An absent claim leaves the
    // stored proof alone, unless the address moved (then it is not proved).
    const moved =
      email !== undefined && email.trim().toLowerCase() !== account.email;
    const verified =
      typeof claimed === "boolean"
        ? claimed
        : moved
          ? false
          : account.emailVerified;
    if (moved || account.emailVerified !== verified) {
      account =
        (await auth.accounts.update(account, {
          emailVerified: verified,
          ...(moved && { email: email.trim().toLowerCase() }),
        })) ?? account;
    }
    const { exp } = principal.claims;
    return viewerOf(account, {
      emailVerified: verified,
      expiresAt: typeof exp === "number" ? new Date(exp * 1000) : new Date(),
    });
  };
}

export function clavixViewer(auth: Pick<Auth, "accounts">) {
  const settings = clavixEnv({ resource: true });
  return clavixResource<Viewer>({
    issuer: settings.issuer,
    audience: settings.audience,
    origin: settings.origin,
    scope: settings.scope,
    // Shared by every instance; the in-process store only without Redis (development).
    replay: redis
      ? redisDpopReplayStore(redis.client, { name: "rouvix:dpop" })
      : memoryDpopReplayStore(),
    carries: clavixRoutes,
    viewerOf: clavixViewerOf(auth),
    onError: (error) => console.error("clavix viewer failed", error),
  });
}
