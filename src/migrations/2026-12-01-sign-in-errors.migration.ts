import { defineMigration } from "@softistx/mongo/migrations";
import en from "./2026-12-01-sign-in-errors/translations.en.json";
import fr from "./2026-12-01-sign-in-errors/translations.fr.json";
import {
  deleteCreatedTranslations,
  translationSeeds,
  upsertTranslations,
} from "./kit";

export const id = "2026-12-01-sign-in-errors";

// The messages of the sign-in codes (a number that is no number, a channel not served yet, a wrong code, a code gone). `down` deletes exactly the keys `up` created.
const seeds = () => translationSeeds({ fr, en });

export const signInErrors = defineMigration({
  id,
  async up({ db, session }) {
    await upsertTranslations({ db, session, migration: id }, seeds());
  },
  async down({ db, session }) {
    await deleteCreatedTranslations(
      { db, session, migration: id },
      seeds().map((seed) => seed.key),
    );
  },
});
