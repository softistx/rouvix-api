import { defineMigration } from "@softistx/mongo/migrations";
import {
  deleteCreatedTranslations,
  translationSeeds,
  upsertTranslations,
} from "./kit";

export const id = "2026-12-29-platform-first-admin";

const fr = {
  "platform.errors.first-admin-joined":
    "Un administrateur a déjà rejoint cet organisme.",
};

const en = {
  "platform.errors.first-admin-joined":
    "An administrator has already joined this organisation.",
};

// The refusal to invite the first administrator again. `down` deletes exactly
// the keys `up` created.
const seeds = () => translationSeeds({ fr, en });

export const platformFirstAdmin = defineMigration({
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
