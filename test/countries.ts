import { type CountryDirectory, countryRegistry } from "@/modules/config";

// The directory of a spec that needs Cameroon only, with no database read.
export const cameroon: CountryDirectory = {
  ...countryRegistry([{ code: "CM", dialCode: "+237", active: true }]),
  fallback: "CM",
  loaded: async () => undefined,
  refresh: async () => undefined,
};
