import { clavixResource, memoryDpopReplayStore } from "@softistx/alxia-clavix";
import type { Viewer } from "@/auth/access";
import type { Auth } from "@/auth/auth";
import { clavixRoutes, clavixViewerOf, type ProfileOf } from "@/config/clavix";
import type { CountryDirectory } from "@/modules/config";
import { cameroon } from "~/countries";

// A local Clavix issuer for the specs: a JWKS over Bun.serve and ES256 access
// tokens signed with its key, unbound (no `cnf`, so the Bearer scheme is
// accepted). The same key is shared by every spec of the run.
export const AUDIENCE = "https://rouvix.test/";
export const SCOPE = "rouvix:api";

const { publicKey, privateKey } = await crypto.subtle.generateKey(
  { name: "ECDSA", namedCurve: "P-256" },
  true,
  ["sign", "verify"],
);
const jwk = {
  ...(await crypto.subtle.exportKey("jwk", publicKey)),
  kid: "k1",
  alg: "ES256",
  use: "sig",
};
const server = Bun.serve({
  port: 0,
  fetch(request): Response {
    const { pathname } = new URL(request.url);
    if (pathname.endsWith("/jwks.json") || pathname.endsWith("/jwks")) {
      return Response.json({ keys: [jwk] });
    }
    return Response.json({ issuer: issuer, jwks_uri: `${issuer}/jwks.json` });
  },
});
server.unref();
export const issuer = `http://localhost:${server.port}`;

const b64 = (value: unknown) =>
  Buffer.from(
    value instanceof Uint8Array ? value : JSON.stringify(value),
  ).toString("base64url");

export interface TokenClaims {
  sub: string;
  email?: string;
  name?: string;
  emailVerified?: boolean;
  locale?: string;
  // Seconds from now; negative mints an expired token.
  expiresIn?: number;
  audience?: string;
}

// An access token for `claims.sub`, as Clavix would sign it.
export async function mintToken(claims: TokenClaims): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: "ES256", typ: "at+jwt", kid: "k1" });
  const body = b64({
    iss: issuer,
    sub: claims.sub,
    aud: claims.audience ?? AUDIENCE,
    exp: now + (claims.expiresIn ?? 3600),
    iat: now,
    jti: crypto.randomUUID(),
    client_id: "rouvix-ui",
    scope: SCOPE,
    auth_time: now,
    ...(claims.email !== undefined && { email: claims.email }),
    ...(claims.name !== undefined && { name: claims.name }),
    ...(claims.locale !== undefined && { locale: claims.locale }),
    ...(claims.emailVerified !== undefined && {
      email_verified: claims.emailVerified,
    }),
  });
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    privateKey,
    new TextEncoder().encode(`${head}.${body}`),
  );
  return `${head}.${body}.${b64(new Uint8Array(signature))}`;
}

// The resource server of a spec's app, against the local issuer, reading the
// viewer as production does (src/config/clavix.ts).
export const testResource = (
  auth: Pick<Auth, "accounts">,
  profileOf: ProfileOf = async () => null,
  countries: CountryDirectory = cameroon,
) =>
  clavixResource<Viewer>({
    issuer,
    audience: AUDIENCE,
    origin: "https://rouvix.test",
    scope: SCOPE,
    replay: memoryDpopReplayStore(),
    carries: clavixRoutes,
    viewerOf: clavixViewerOf(auth, { profileOf, countries, now: Date.now }),
  });

// The Standard Webhooks signing secret of the specs (whsec_ + base64, fake).
export const webhookSecret = `whsec_${Buffer.from("rouvix-spec-webhook-secret-0000").toString("base64")}`;
