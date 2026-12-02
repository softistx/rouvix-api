import { defineMigration } from "@softistx/mongo/migrations";
import en from "./2026-12-05-organisations-register-errors/translations.en.json";
import fr from "./2026-12-05-organisations-register-errors/translations.fr.json";
import {
  deleteCreatedTranslations,
  translationSeeds,
  upsertTranslations,
} from "./kit";

export const id = "2026-12-05-organisations-register-errors";

// The messages of the organisations' verification and safe place codes (pending, already verified, not verified, no location) and of the register's (not found, invalid status, stale version, too early, handover not found). `down` deletes exactly the keys `up` created.
const seeds = () => translationSeeds({ fr, en });

export const organisationsRegisterErrors = defineMigration({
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
