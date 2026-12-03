import type { AuthApp } from "~/auth";
import { mintToken } from "~/clavix";

// The public repository holds fake numbers only: +237 6 00 00 00 xx.
export const fakePhone = (n: number) =>
  `+237 6 00 00 00 ${String(n).padStart(2, "0")}`;
export const fakeE164 = (n: number) => fakePhone(n).replaceAll(" ", "");

// The e-mail address of the fake account of `phone`: one per number, on the
// reserved test domain.
export const fakeEmail = (phone: string) =>
  `p${phone.replace(/\D/g, "")}@rouvix.test`;

// The account of `phone`, made once (a second call finds it): its row as the
// first request of a Clavix token would make it, with the number as its contact
// and proven phone and an e-mail address `fakeEmail(phone)`. `verified` is
// whether the token proves that address (declaring and claiming need it): the
// quick way into a spec that is not about sign-up. The returned account does
// not carry it, the token does (`signedIn`).
export async function accountOf(
  kit: AuthApp,
  phone: string,
  name = "Test Person",
  verified = true,
) {
  const e164 = phone.replaceAll(" ", "");
  const email = fakeEmail(e164);
  const known = await kit.auth.accounts.findByEmail(email);
  if (known !== null) return known;
  const made = await kit.auth.accounts.upsertFromClaims(crypto.randomUUID(), {
    email,
    name,
    locale: "fr",
  });
  return kit.auth.accounts.update(made, {
    contactPhone: e164,
    provenPhone: e164,
    countryCode: "CM",
    emailVerified: verified,
  });
}

// An account of `phone` and an access token Clavix would have signed for it
// (test/clavix.ts), which a client sends as a bearer. `verified: false` is a
// token whose `email_verified` is false. The sign-in itself is Clavix's, so
// no spec signs in. Returns the account and the token.
export async function signedIn(
  kit: AuthApp,
  options: { phone?: string; name?: string; verified?: boolean } = {},
) {
  const phone = options.phone ?? fakeE164(1);
  const account = await accountOf(
    kit,
    phone,
    options.name,
    options.verified ?? true,
  );
  if (account === null) throw new Error("expected an account");
  const token = await mintToken({
    sub: account.id,
    email: account.email,
    ...(account.name !== null && { name: account.name }),
    emailVerified: options.verified ?? true,
  });
  return { account, token, phone };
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
