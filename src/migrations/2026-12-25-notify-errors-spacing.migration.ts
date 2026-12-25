import { defineMigration } from "@softistx/mongo/migrations";
import { upsertTranslations } from "./kit";

export const id = "2026-12-25-notify-errors-spacing";

const key = "notifications.errors.invalid-subscription";
const text = (space: string) =>
  `Cet appareil ne peut pas recevoir de notifications${space}: son abonnement n'est pas valide.`;

// The French message of `2026-12-23-notify-errors` had a plain space before
// its colon: a narrow no-break one keeps the colon on its line. `down` puts
// the first text back.
export const notifyErrorsSpacing = defineMigration({
  id,
  async up({ db, session }) {
    await upsertTranslations({ db, session, migration: id }, [
      { key, texts: { fr: text("\u202f") } },
    ]);
  },
  async down({ db, session }) {
    await upsertTranslations({ db, session, migration: id }, [
      { key, texts: { fr: text(" ") } },
    ]);
  },
});
