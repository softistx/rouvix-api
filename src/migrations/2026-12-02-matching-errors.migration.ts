import { defineMigration } from "@softistx/mongo/migrations";
import en from "./2026-12-02-matching-errors/translations.en.json";
import fr from "./2026-12-02-matching-errors/translations.fr.json";
import {
  deleteCreatedTranslations,
  translationSeeds,
  upsertTranslations,
} from "./kit";

export const id = "2026-12-02-matching-errors";

// The messages of the matching and alerts' codes (match not found, alert limit, alert not found, too many alerts). `down` deletes exactly the keys `up` created.
const seeds = () => translationSeeds({ fr, en });

export const matchingErrors = defineMigration({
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
