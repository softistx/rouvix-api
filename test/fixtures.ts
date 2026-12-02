import { findOrCreateByEmail } from "@/modules/accounts/accounts.janus";
import type { AuthApp } from "~/auth";

// The public repository holds fake numbers only: +237 6 00 00 00 xx.
export const fakePhone = (n: number) =>
  `+237 6 00 00 00 ${String(n).padStart(2, "0")}`;
export const fakeE164 = (n: number) => fakePhone(n).replaceAll(" ", "");

// The e-mail address of the fake account of `phone`: one per number, on the
// reserved test domain.
export const fakeEmail = (phone: string) =>
  `p${phone.replace(/\D/g, "")}@rouvix.test`;

// The account of `phone`, or null: made once (a second call finds it), with the
// number as its janus phone (so a code can sign it in) and as its contact
// phone, and an e-mail address `fakeEmail(phone)` that is verified (unless
// `verified` is false), so it may
// declare and claim: the quick way into a spec that is not about sign-up.
export async function accountOf(
  kit: AuthApp,
  phone: string,
  name = "Test Person",
  verified = true,
) {
  const e164 = phone.replaceAll(" ", "");
  const found = await findOrCreateByEmail(kit.auth.accounts, {
    email: fakeEmail(e164),
    phone: e164,
    contactPhone: e164,
    name,
    locale: "fr",
    countryCode: "CM",
    trustScore: 50,
    finderBadge: false,
    suspendedAt: null,
  });
  if (found === null) return null;
  // Only a new account is proved: `verified: false` is the legacy account of
  // phone-code sign-in (janus refuses a code for a number beside a proved e-mail).
  return found.created && verified
    ? kit.auth.accounts.setEmailVerified(found.account, true)
    : found.account;
}

// An account of `phone`, with a session opened through janus's own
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

// The phone of a viewer a spec made with one; throws when it has none.
export function phoneOf(viewer: { phone: string | null }): string {
  if (viewer.phone === null) throw new Error("the viewer has no phone");
  return viewer.phone;
}
