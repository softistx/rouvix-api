import { defineMigration } from "@softistx/mongo/migrations";
import en from "./2026-12-08-email-signup-errors/translations.en.json";
import fr from "./2026-12-08-email-signup-errors/translations.fr.json";
import {
  deleteCreatedTranslations,
  translationSeeds,
  upsertTranslations,
} from "./kit";

export const id = "2026-12-08-email-signup-errors";

// The messages of the codes e-mail and password sign-up adds (a phone to declare or claim, an e-mail not yet proved, wrong credentials, a short password, a dead link). `down` deletes exactly the keys `up` created.
const seeds = () => translationSeeds({ fr, en });

export const emailSignupErrors = defineMigration({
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
