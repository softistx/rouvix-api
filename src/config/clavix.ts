import {
  type ClavixPrincipal,
  clavixResource,
  memoryDpopReplayStore,
} from "@softistx/alxia-clavix";
import { clavixEnv } from "@softistx/alxia-clavix/env";
import {
  CLAVIX_USERS_READ_SCOPE,
  type ClavixMachine,
  clavixMachine,
} from "@softistx/alxia-clavix/machine";
import { redisDpopReplayStore } from "@softistx/alxia-redis";
import { type Viewer, viewerOf } from "@/auth/access";
import type { Auth } from "@/auth/auth";
import { profilePatchOf } from "@/modules/accounts";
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

// What Clavix knows of a user. Access tokens carry no `email`, `email_verified`
// or `name` (they belong to the profile), so the app reads them through the
// machine client (`clavix:users.read`). `null`: Clavix has no such user.
export interface ClavixProfile {
  email: string;
  emailVerified: boolean;
  name: string | null;
  givenName?: string | null;
  familyName?: string | null;
  locale?: string | null;
  // The picture's URL at Clavix: read server side only (`GET /media/avatar`).
  picture?: string | null;
}
export type ProfileOf = (sub: string) => Promise<ClavixProfile | null>;

// The machine client is built on first use, once per process.
export function clavixProfileOf(): ProfileOf {
  let machine: ClavixMachine | undefined;
  return async (sub) => {
    machine ??= clavixMachine.fromEnv(clavixEnv({ resource: true }), {
      scope: CLAVIX_USERS_READ_SCOPE,
    });
    const user = await machine.user({ id: sub });
    return user === null
      ? null
      : {
          email: user.email,
          emailVerified: user.emailVerified,
          name: user.name,
          givenName: user.givenName,
          familyName: user.familyName,
          locale: user.locale,
          picture: user.picture,
        };
  };
}

// A known `sub`'s profile is read again at most once per minute.
export const PROFILE_REFRESH_MS = 60_000;

// The principal's account as the API's viewer. The row of an unknown `sub` is
// made from the profile Clavix holds (`profileOf`), or from the token's claims
// when it carries an `email`; a user Clavix does not know, or one with no
// address, is refused (401). A failing Clavix throws (onError logs it, no row
// is made). A known `sub` keeps its stored address unless a claim or the
// refreshed profile says otherwise; a failed refresh never refuses the request.
export function clavixViewerOf(
  auth: Pick<Auth, "accounts">,
  ports: { profileOf: ProfileOf; now: () => number },
) {
  const refreshed = new Map<string, number>();
  const refreshDue = (sub: string) => {
    const now = ports.now();
    const last = refreshed.get(sub);
    if (last !== undefined && now - last < PROFILE_REFRESH_MS) return false;
    if (refreshed.size > 1000) {
      for (const [key, at] of refreshed) {
        if (now - at >= PROFILE_REFRESH_MS) refreshed.delete(key);
      }
    }
    refreshed.set(sub, now);
    return true;
  };
  return async (principal: ClavixPrincipal): Promise<Viewer | null> => {
    const sub = principal.subject;
    const email = claimOf(principal, "email");
    const known = await auth.accounts.find(sub);
    const name = claimOf(principal, "name");
    const locale = claimOf(principal, "locale")?.startsWith("en") ? "en" : "fr";
    const claimed = principal.claims["email_verified"];
    let account: NonNullable<typeof known>;
    if (known === null) {
      if (await auth.accounts.isErased(sub)) return null;
      const profile =
        email === undefined ? await ports.profileOf(sub) : undefined;
      if (profile === null) return null;
      const address = email ?? profile?.email;
      if (address === undefined || address.trim() === "") return null;
      refreshed.set(sub, ports.now());
      account = await auth.accounts.upsertFromClaims(sub, {
        email: address,
        name: name ?? profile?.name ?? undefined,
        givenName: claimOf(principal, "given_name") ?? profile?.givenName,
        familyName: claimOf(principal, "family_name") ?? profile?.familyName,
        pictureUrl: claimOf(principal, "picture") ?? profile?.picture,
        locale,
      });
      if (
        profile !== undefined &&
        account.emailVerified !== profile.emailVerified
      ) {
        account =
          (await auth.accounts.update(account, {
            emailVerified: profile.emailVerified,
          })) ?? account;
      }
    } else {
      account = known;
      if (email === undefined && refreshDue(sub)) {
        try {
          const profile = await ports.profileOf(sub);
          const address = profile?.email.trim().toLowerCase();
          if (
            profile !== null &&
            address !== undefined &&
            address !== "" &&
            (address !== account.email ||
              profile.emailVerified !== account.emailVerified)
          ) {
            account =
              (await auth.accounts.update(account, {
                email: address,
                emailVerified: profile.emailVerified,
              })) ?? account;
          }
          // The account follows Clavix's name, names, locale and picture.
          const patch =
            profile === null ? {} : profilePatchOf(account, profile);
          if (Object.keys(patch).length > 0) {
            account = (await auth.accounts.update(account, patch)) ?? account;
          }
        } catch (error) {
          console.error("clavix profile refresh failed", error);
        }
      }
    }
    // A claim, when the token carries one, beats the stored address and proof;
    // a changed address never reads as verified under the old one. An absent
    // claim leaves the stored proof alone, unless the address moved.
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

export function clavixViewer(
  auth: Pick<Auth, "accounts">,
  profileOf: ProfileOf,
) {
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
    viewerOf: clavixViewerOf(auth, { profileOf, now: Date.now }),
    onError: (error) => console.error("clavix viewer failed", error),
  });
}
