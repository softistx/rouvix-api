import { countryOf } from "./accounts.utils";

// What the first sign-in of an account sets, from the account janus signed up
// (the number alone, every other field its default) or signed in. Nothing for
// an account that has them: a name already given is never replaced by a typed
// one, and a country already set stays.
export function signInPatch(
  user: {
    phone?: string | undefined;
    name: string | null;
    countryCode: string | null;
  },
  input: { displayName: string | null; language: "fr" | "en" },
): { name?: string; countryCode?: string; locale?: "fr" | "en" } {
  const fresh = user.name === null && user.countryCode === null;
  const name = user.name === null ? input.displayName?.trim() : undefined;
  const country =
    user.countryCode === null ? countryOf(user.phone ?? "") : null;
  return {
    ...(name ? { name } : {}),
    ...(country === null ? {} : { countryCode: country }),
    ...(fresh ? { locale: input.language } : {}),
  };
}
