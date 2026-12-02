import { defineMigration } from "@softistx/mongo/migrations";
import en from "./2026-12-07-documents-errors/translations.en.json";
import fr from "./2026-12-07-documents-errors/translations.fr.json";
import {
  deleteCreatedTranslations,
  translationSeeds,
  upsertTranslations,
} from "./kit";

export const id = "2026-12-07-documents-errors";

// The messages of the documents codes (a receipt for a found item or a draft), the receipt's declaration (a rouvix declaration, not an official document) and the two words of the poster's line (lost, found). `down` deletes exactly the keys `up` created.
const seeds = () => translationSeeds({ fr, en });

export const documentsErrors = defineMigration({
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
