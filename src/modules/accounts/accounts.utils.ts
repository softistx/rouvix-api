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
// not known and never touches the row, `null` means unset at Clavix.
export interface ClavixProfileFields {
  name?: string | null | undefined;
  givenName?: string | null | undefined;
  familyName?: string | null | undefined;
  locale?: string | null | undefined;
  picture?: string | null | undefined;
}

// The fields of `account` that Clavix's profile changes: the account follows
// Clavix's name, given and family names, locale and picture. A name or locale
// Clavix does not hold (null) leaves the app's own; a given or family name or a
// picture Clavix no longer holds is cleared. Empty when nothing differs.
export function profilePatchOf(
  account: {
    name: string | null;
    givenName: string | null;
    familyName: string | null;
    pictureUrl: string | null;
    locale: "fr" | "en";
  },
  profile: ClavixProfileFields,
) {
  const patch: {
    name?: string;
    givenName?: string | null;
    familyName?: string | null;
    pictureUrl?: string | null;
    locale?: "fr" | "en";
  } = {};
  const name = profile.name?.trim();
  if (name && name !== account.name) patch.name = name;
  const given = profile.givenName;
  if (given !== undefined && (given?.trim() || null) !== account.givenName) {
    patch.givenName = given?.trim() || null;
  }
  const family = profile.familyName;
  if (family !== undefined && (family?.trim() || null) !== account.familyName) {
    patch.familyName = family?.trim() || null;
  }
  const picture = profile.picture;
  if (picture !== undefined && (picture || null) !== account.pictureUrl) {
    patch.pictureUrl = picture || null;
  }
  if (profile.locale) {
    const locale = profile.locale.startsWith("en") ? "en" : "fr";
    if (locale !== account.locale) patch.locale = locale;
  }
  return patch;
}
