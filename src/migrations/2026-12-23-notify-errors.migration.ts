import { defineMigration } from "@softistx/mongo/migrations";
import en from "./2026-12-23-notify-errors/translations.en.json";
import fr from "./2026-12-23-notify-errors/translations.fr.json";
import {
  deleteCreatedTranslations,
  translationSeeds,
  upsertTranslations,
} from "./kit";

export const id = "2026-12-23-notify-errors";

// The messages of what @softistx/notify refuses: a push subscription or a
// preference change that is not valid. `down` deletes exactly the keys `up`
// created.
const seeds = () => translationSeeds({ fr, en });

export const notifyErrors = defineMigration({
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
