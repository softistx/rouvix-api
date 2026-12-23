import {
  type CountryDirectory,
  countryDirectory,
  readCountries,
} from "@/modules/config";
import { mongo } from "./db";
import { env } from "./env";

// The server's country directory, over the `countries` collection.
export const serverCountries = (): CountryDirectory =>
  countryDirectory({
    read: () => readCountries(mongo),
    fallback: env.DEFAULT_COUNTRY,
    now: Date.now,
  });
