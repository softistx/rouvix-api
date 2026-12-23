import { defineMigration } from "@softistx/mongo/migrations";
import seeds from "./2026-12-23-francophone-countries/countries.json";
import { deleteCreatedDocuments, insertMissing } from "./kit";

export const id = "2026-12-23-francophone-countries";

// The francophone African countries the platform can open, all inactive:
// opening one is `setCountry(active: true)`. `up` inserts what is missing and
// never touches a country that exists; `down` deletes the ids it seeds. The
// phone patterns check a length only, and no ID number pattern is assumed.
export const francophoneCountries = defineMigration({
  id,
  async up({ db, session }) {
    await insertMissing({ db, session, migration: id }, "countries", seeds);
  },
  async down({ db, session }) {
    await deleteCreatedDocuments(
      { db, session, migration: id },
      "countries",
      seeds.map((document) => document._id),
    );
  },
});
