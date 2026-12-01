import { defineMigration } from "@softistx/mongo/migrations";
import en from "./2026-12-04-chat-handover-errors/translations.en.json";
import fr from "./2026-12-04-chat-handover-errors/translations.fr.json";
import {
  deleteCreatedTranslations,
  translationSeeds,
  upsertTranslations,
} from "./kit";

export const id = "2026-12-04-chat-handover-errors";

// The messages of the conversations' and the handovers' codes (not participant, blocked content, blocked; wrong code, attempts, not agreed, not proposed, already agreed, not finder, not claimant, not confirmed, review closed, already reviewed). `down` deletes exactly the keys `up` created.
const seeds = () => translationSeeds({ fr, en });

export const chatHandoverErrors = defineMigration({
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
