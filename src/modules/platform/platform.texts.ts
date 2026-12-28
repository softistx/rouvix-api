import type { Role } from "@softistx/alxia-operators";

export type OperatorLanguage = "fr" | "en";

// The words of the mail that invites an operator.
export const OPERATOR_WORDS = {
  fr: {
    subject: "Invitation à administrer la plateforme rouvix",
    invited: (inviter: string | null) =>
      inviter
        ? `${inviter} vous invite à administrer la plateforme rouvix.`
        : "Vous êtes invité à administrer la plateforme rouvix.",
    role: (role: Role) =>
      `Rôle : ${{ owner: "propriétaire", admin: "administrateur", viewer: "lecteur" }[role]}.`,
    action: "Accepter l'invitation",
    expiry: (day: string) => `Ce lien expire le ${day}.`,
  },
  en: {
    subject: "Invitation to administer the rouvix platform",
    invited: (inviter: string | null) =>
      inviter
        ? `${inviter} invites you to administer the rouvix platform.`
        : "You are invited to administer the rouvix platform.",
    role: (role: Role) => `Role: ${role}.`,
    action: "Accept the invitation",
    expiry: (day: string) => `This link expires on ${day}.`,
  },
};
