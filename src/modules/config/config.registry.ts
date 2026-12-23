// What a country is to a phone number: its ISO code, dial code and whether the
// platform serves it.
export interface CountryEntry {
  code: string;
  dialCode: string;
  active: boolean;
}

export interface CountryRegistry {
  // The active country of an E.164 number, the longest dial code winning, or
  // null when no active country's dial code starts it.
  ofPhone(phone: string): string | null;
  // The dial code that starts the number, inactive countries included.
  dialCodeOf(phone: string): string | null;
  isActive(code: string): boolean;
}

// An immutable read of the countries, built once per load.
export function countryRegistry(
  entries: readonly CountryEntry[],
): CountryRegistry {
  const longestFirst = [...entries].sort(
    (a, b) =>
      b.dialCode.length - a.dialCode.length || a.code.localeCompare(b.code),
  );
  const active = longestFirst.filter((entry) => entry.active);
  return {
    ofPhone: (phone) =>
      active.find((entry) => phone.startsWith(entry.dialCode))?.code ?? null,
    dialCodeOf: (phone) =>
      longestFirst.find((entry) => phone.startsWith(entry.dialCode))
        ?.dialCode ?? null,
    isActive: (code) => active.some((entry) => entry.code === code),
  };
}
