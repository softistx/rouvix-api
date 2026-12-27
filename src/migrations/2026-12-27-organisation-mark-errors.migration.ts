import { defineMigration } from "@softistx/mongo/migrations";
import {
  deleteCreatedTranslations,
  translationSeeds,
  upsertTranslations,
} from "./kit";

export const id = "2026-12-27-organisation-mark-errors";

const fr = {
  "organisations.errors.logo-and-icon":
    "Choisissez une image ou un symbole, pas les deux.",
  "organisations.errors.logo-not-found":
    "Cette image est introuvable. Envoyez-la à nouveau.",
};

const en = {
  "organisations.errors.logo-and-icon":
    "Choose a picture or a symbol, not both.",
  "organisations.errors.logo-not-found":
    "This picture cannot be found. Upload it again.",
};

// The messages of an organisation's own mark. `down` deletes exactly the keys
// `up` created.
const seeds = () => translationSeeds({ fr, en });

export const organisationMarkErrors = defineMigration({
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
