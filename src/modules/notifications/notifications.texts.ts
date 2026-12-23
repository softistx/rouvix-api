import type { NotificationKind } from "./notifications.catalogue";

export type Language = "fr" | "en";

// The words of a notice, per language of the account. Fixed sentences: they
// name the kind of event and nothing of the item, a phone number or an ID.
export const SENTENCES: Record<Language, Record<NotificationKind, string>> = {
  fr: {
    MATCH: "Un objet pourrait correspondre à une de vos annonces.",
    MESSAGE: "Vous avez un nouveau message.",
    CLAIM: "Une réclamation vous concerne.",
    ALERT: "Une annonce correspond à votre alerte.",
    MODERATION: "La modération a pris une décision qui vous concerne.",
    EXPIRY: "Une de vos annonces expire bientôt : prolongez-la pour la garder.",
    ID_UNCLAIMED:
      "Une pièce d'identité trouvée n'a pas été réclamée : des lieux sûrs sont proposés.",
  },
  en: {
    MATCH: "An item may match one of your listings.",
    MESSAGE: "You have a new message.",
    CLAIM: "A claim concerns you.",
    ALERT: "A listing matches your alert.",
    MODERATION: "The moderators made a decision that concerns you.",
    EXPIRY: "One of your listings expires soon: extend it to keep it.",
    ID_UNCLAIMED:
      "A found ID document was not claimed: safe places are suggested.",
  },
};
