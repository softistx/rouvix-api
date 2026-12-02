import { findOrCreateByPhone } from "@/modules/accounts/accounts.janus";
import type { AuthApp } from "~/auth";

// The public repository holds fake numbers only: +237 6 00 00 00 xx.
export const fakePhone = (n: number) =>
  `+237 6 00 00 00 ${String(n).padStart(2, "0")}`;
export const fakeE164 = (n: number) => fakePhone(n).replaceAll(" ", "");

// The account holding `phone`, or null: a phone type has no lookup by number,
// so it is the creation that finds it (src/modules/accounts/accounts.janus.ts).
export async function accountOf(
  kit: AuthApp,
  phone: string,
  name = "Test Person",
) {
  const found = await findOrCreateByPhone(kit.auth.accounts, phone, {
    phone,
    name,
    locale: "fr",
    countryCode: "CM",
    trustScore: 50,
    finderBadge: false,
    suspendedAt: null,
    email: null,
    emailVerifiedAt: null,
  });
  return found?.account ?? null;
}

// An account holding `phone`, with a session opened through janus's own
// `signInProven` (the privileged call for a proof the server verified, which
// a spec is): no code is asked or sent. The quick way into a spec that is not
// about signing in; the sign-in's own specs go through the real flow
// (`signInWithCode`). Returns the account and the bearer token a client sends.
export async function signedIn(
  kit: AuthApp,
  options: { phone?: string; name?: string } = {},
) {
  const phone = options.phone ?? fakeE164(1);
  const account = await accountOf(kit, phone, options.name);
  if (account === null) throw new Error("expected an account");
  const session = await kit.auth.accounts.signInProven(account);
  if (session.status !== "signedIn") throw new Error("expected a session");
  return { account, token: session.token, phone };
}

// An account that uploaded a drawn photo to `/media/listing-photos`, as a
// browser does through its BFF: the raw body with its length, a bearer token and
// the client header. Returns the media key. The picture is a generated gradient,
// never a real photo.
export async function uploadPhoto(
  kit: AuthApp,
  token: string,
  bytes: Uint8Array,
  type = "image/jpeg",
) {
  const response = await kit.app.fetch(
    new Request("http://localhost/media/listing-photos", {
      method: "PUT",
      headers: {
        "content-type": type,
        "content-length": String(bytes.length),
        authorization: `Bearer ${token}`,
        "x-rouvix-client": "spec",
      },
      body: bytes as BodyInit,
    }),
  );
  return {
    status: response.status,
    key: ((await response.json()) as { key?: string }).key ?? "",
  };
}
