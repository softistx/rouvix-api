// The notice pinned in every conversation (spec §5.10), in each language.
// Words, not an error: it is data of the chat, shown above the messages.
const SCAM_NOTICE = {
  fr: "Ne payez jamais pour récupérer un objet et n’envoyez jamais d’argent : ni frais, ni avance, ni mobile money. Remettez l’objet en main propre, dans un lieu sûr, avec le code de remise. Ne partagez aucun numéro ni lien dans les premiers messages.",
  en: "Never pay to get an item back and never send money: no fee, no advance, no mobile money. Hand the item over in person, in a safe place, with the handover code. Share no phone number or link in the first messages.",
} as const;

export const scamNotice = (locale: string) =>
  locale === "en" ? SCAM_NOTICE.en : SCAM_NOTICE.fr;

// What a side with no display name is called to the other.
export const anonymousName = (locale: string) =>
  locale === "en" ? "Rouvix user" : "Utilisateur Rouvix";
