import { defineMigration } from "@softistx/mongo/migrations";
import en from "./2026-12-06-moderation-errors/translations.en.json";
import fr from "./2026-12-06-moderation-errors/translations.fr.json";
import {
  deleteCreatedTranslations,
  translationSeeds,
  upsertTranslations,
} from "./kit";

export const id = "2026-12-06-moderation-errors";

// The messages of the moderation codes (target, own target, report and account states, staff accounts) and of the two verification decisions organisations gained (no request waiting, not verified). `down` deletes exactly the keys `up` created.
const seeds = () => translationSeeds({ fr, en });

export const moderationErrors = defineMigration({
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
