import type { MemberRole } from "./models";

export type MailLanguage = "fr" | "en";

// The words of the invitation mail, in the inviter's request language. The
// recipient may have no account yet, so no language of theirs is known.
export const INVITATION_WORDS = {
  fr: {
    subject: (organisation: string) =>
      `Invitation à rejoindre ${organisation} sur Rouvix`,
    invited: (organisation: string, inviter: string | null) =>
      inviter === null
        ? `Vous êtes invité(e) à rejoindre ${organisation} sur Rouvix.`
        : `${inviter} vous invite à rejoindre ${organisation} sur Rouvix.`,
    role: (role: MemberRole) =>
      `Votre rôle : ${role === "ADMIN" ? "administrateur" : "agent"}.`,
    action: "Rejoindre l'organisation",
    code: "Si le bouton ne fonctionne pas, saisissez ce code dans Rouvix :",
    expiry: (days: number) => `Cette invitation expire dans ${days} jours.`,
  },
  en: {
    subject: (organisation: string) =>
      `Invitation to join ${organisation} on Rouvix`,
    invited: (organisation: string, inviter: string | null) =>
      inviter === null
        ? `You are invited to join ${organisation} on Rouvix.`
        : `${inviter} invites you to join ${organisation} on Rouvix.`,
    role: (role: MemberRole) =>
      `Your role: ${role === "ADMIN" ? "administrator" : "agent"}.`,
    action: "Join the organisation",
    code: "If the button does not work, enter this code in Rouvix:",
    expiry: (days: number) => `This invitation expires in ${days} days.`,
  },
};
