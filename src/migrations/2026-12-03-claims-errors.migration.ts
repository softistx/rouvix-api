import { defineMigration } from "@softistx/mongo/migrations";
import en from "./2026-12-03-claims-errors/translations.en.json";
import fr from "./2026-12-03-claims-errors/translations.fr.json";
import {
  deleteCreatedTranslations,
  translationSeeds,
  upsertTranslations,
} from "./kit";

export const id = "2026-12-03-claims-errors";

// The messages of the claims' codes (own listing, limits, lock, failed proof, not open, already claimed, claim not found, not pending). `down` deletes exactly the keys `up` created.
const seeds = () => translationSeeds({ fr, en });

export const claimsErrors = defineMigration({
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
