import { defineMigration } from "@softistx/mongo/migrations";
import en from "./2026-12-22-handover-code-errors/translations.en.json";
import fr from "./2026-12-22-handover-code-errors/translations.fr.json";
import {
  deleteCreatedTranslations,
  translationSeeds,
  upsertTranslations,
} from "./kit";

export const id = "2026-12-22-handover-code-errors";

// The messages of an expired handover code, of one not shown yet and of a
// proposal changed before it was accepted. `down`
// deletes exactly the keys `up` created.
const seeds = () => translationSeeds({ fr, en });

export const handoverCodeErrors = defineMigration({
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
