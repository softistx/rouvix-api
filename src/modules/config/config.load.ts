import type { AppMongo } from "@/config/db";
import type { CountryEntry } from "./config.registry";

// Every country as the directory reads it, inactive ones included.
export async function readCountries(mongo: AppMongo): Promise<CountryEntry[]> {
  const rows = await mongo.db.countries.findMany({ filter: {} });
  return rows.map((row) => ({
    code: row._id,
    dialCode: row.dialCode,
    active: row.active,
  }));
}
