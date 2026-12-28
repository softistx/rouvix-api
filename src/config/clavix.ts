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
import type { CountryDirectory } from "@/modules/config";
import { openAccount, reconcileClaims, refreshAccount } from "./clavix-account";
import { assertMachineClient } from "./clavix-boot";
import { refreshClock } from "./clavix-refresh";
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
  // The picture's URL at Clavix: read server side only (`GET /media/accounts/:accountId/picture`).
  picture?: string | null;
}
export type ProfileOf = (sub: string) => Promise<ClavixProfile | null>;

// The machine client is built on first use, once per process. The same client
// serves the viewer (address and proof), the `IdentityDirectory` (name and
// photo, read live, never stored) and the account-picture route.
export function clavixMachineOf(): Pick<ClavixMachine, "user"> {
  let machine: ClavixMachine | undefined;
  return {
    user: (input) => {
      machine ??= clavixMachine.fromEnv(clavixEnv({ resource: true }), {
        scope: CLAVIX_USERS_READ_SCOPE,
      });
      return machine.user(input);
    },
  };
}

export function clavixProfileOf(
  machine: Pick<ClavixMachine, "user"> = clavixMachineOf(),
): ProfileOf {
  return async (sub) => {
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

// The principal's account as the API's viewer. The row of an unknown `sub` is
// made from the profile Clavix holds (`profileOf`), or from the token's claims
// when it carries an `email`; a user Clavix does not know, or one with no
// address, is refused (401). A failing Clavix throws (onError logs it, no row
// is made). A known `sub` keeps its stored address unless a claim or the
// refreshed profile says otherwise; a failed refresh never refuses the request.
export function clavixViewerOf(
  auth: Pick<Auth, "accounts">,
  ports: {
    profileOf: ProfileOf;
    countries: CountryDirectory;
    now: () => number;
  },
) {
  const clock = refreshClock(ports.now);
  return async (principal: ClavixPrincipal): Promise<Viewer | null> => {
    const sub = principal.subject;
    const email = claimOf(principal, "email");
    const known = await auth.accounts.find(sub);
    let row = known;
    if (row === null) {
      const locale = claimOf(principal, "locale")?.startsWith("en")
        ? "en"
        : "fr";
      row = await openAccount(
        auth.accounts,
        { sub, email, locale },
        { profileOf: ports.profileOf, opened: () => clock.mark(sub) },
      );
      if (row === null) return null;
    } else if (email === undefined && clock.due(sub)) {
      row = await refreshAccount(auth.accounts, row, sub, ports.profileOf);
    }
    const { account, emailVerified } = await reconcileClaims(
      auth.accounts,
      row,
      { email, verified: principal.claims["email_verified"] },
    );
    const { exp, auth_time: signedInAt } = principal.claims;
    await ports.countries.loaded();
    return viewerOf(account, ports.countries, {
      emailVerified,
      expiresAt: typeof exp === "number" ? new Date(exp * 1000) : new Date(),
      authenticatedAt: Number.isFinite(signedInAt)
        ? new Date((signedInAt as number) * 1000)
        : null,
    });
  };
}

export function clavixViewer(
  auth: Pick<Auth, "accounts">,
  profileOf: ProfileOf,
  countries: CountryDirectory,
) {
  const settings = clavixEnv({ resource: true });
  assertMachineClient(settings);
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
    viewerOf: clavixViewerOf(auth, { profileOf, countries, now: Date.now }),
    onError: (error) => console.error("clavix viewer failed", error),
  });
}
