// The countries the platform serves, by dial code: Cameroon first. Another
// country is configuration (spec §5.2), added here until that module exists.
const DIAL_CODES: Readonly<Record<string, string>> = { "+237": "CM" };

// The ISO country of an E.164 number, or null when its dial code is unknown.
export function countryOf(phone: string): string | null {
  const prefix = Object.keys(DIAL_CODES).find((code) => phone.startsWith(code));
  return prefix === undefined ? null : (DIAL_CODES[prefix] ?? null);
}

export type GlobalRole = "USER" | "MODERATOR" | "PLATFORM_ADMIN";

// The roles of an account over the platform: every account is a `USER`; a
// platform admin is a moderator too. Organisation roles are the memberships.
export function rolesOf(held: {
  moderator: boolean;
  platformAdmin: boolean;
}): GlobalRole[] {
  return [
    "USER",
    ...(held.moderator ? (["MODERATOR"] as const) : []),
    ...(held.platformAdmin ? (["PLATFORM_ADMIN"] as const) : []),
  ];
}

// What Clavix says of a person's profile; a field left out (`undefined`) is
// not known, `null` means unset at Clavix.
export interface ClavixProfileFields {
  name?: string | null | undefined;
  givenName?: string | null | undefined;
  familyName?: string | null | undefined;
  locale?: string | null | undefined;
  picture?: string | null | undefined;
}

// A person's identity as Clavix holds it, read live and never stored by the
// app: every field null when unknown or when Clavix could not be read.
export interface Identity {
  name: string | null;
  givenName: string | null;
  familyName: string | null;
  locale: "fr" | "en" | null;
  // The picture's URL at Clavix: server side only, never in the schema.
  pictureUrl: string | null;
}

export const NO_IDENTITY: Identity = {
  name: null,
  givenName: null,
  familyName: null,
  locale: null,
  pictureUrl: null,
};

const trimmed = (value: string | null | undefined) => value?.trim() || null;

// The identity a Clavix profile gives (`null`: Clavix knows no such user).
export function identityOf(profile: ClavixProfileFields | null): Identity {
  if (profile === null) return NO_IDENTITY;
  return {
    name: trimmed(profile.name),
    givenName: trimmed(profile.givenName),
    familyName: trimmed(profile.familyName),
    locale: profile.locale
      ? profile.locale.startsWith("en")
        ? "en"
        : "fr"
      : null,
    pictureUrl: profile.picture || null,
  };
}

// The cache's entry for `at`, or undefined once it is `ttlMs` old.
export const freshEntry = <T>(
  entry: { at: number; value: T } | undefined,
  now: number,
  ttlMs: number,
) => (entry !== undefined && now - entry.at < ttlMs ? entry.value : undefined);

const PICTURE_KEY =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// The key of a Clavix picture URL: its last path segment, extension stripped
// and lowercased, when it is a UUID; null otherwise (no URL, or another shape).
export function pictureKeyOf(url: string | null): string | null {
  if (url === null) return null;
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return null;
  }
  const last = path.split("/").filter(Boolean).pop() ?? "";
  const key = last.replace(/\.[^.]+$/, "").toLowerCase();
  return PICTURE_KEY.test(key) ? key : null;
}
