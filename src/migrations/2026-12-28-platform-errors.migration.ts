import { defineMigration } from "@softistx/mongo/migrations";
import {
  deleteCreatedTranslations,
  translationSeeds,
  upsertTranslations,
} from "./kit";

export const id = "2026-12-28-platform-errors";

const fr = {
  "platform.errors.not-found": "Introuvable.",
  "platform.errors.forbidden": "Votre rôle sur la plateforme ne le permet pas.",
  "platform.errors.sign-in-again":
    "Reconnectez-vous pour confirmer ce changement.",
  "platform.errors.already-operator": "Cette personne est déjà opératrice.",
  "platform.errors.last-owner":
    "La plateforme doit garder au moins un propriétaire.",
  "platform.errors.account-not-found": "Ce compte est introuvable.",
  "platform.errors.account-disabled": "Ce compte est désactivé.",
  "platform.errors.email-invalid": "Cette adresse e-mail n'est pas valide.",
  "platform.errors.role-invalid": "Ce rôle n'existe pas.",
  "platform.errors.email-not-verified":
    "Vérifiez d'abord votre adresse e-mail.",
  "platform.errors.email-mismatch":
    "Cette invitation est destinée à une autre adresse.",
  "platform.errors.invitation-invalid": "Cette invitation n'est plus valable.",
  "platform.errors.invitation-not-pending":
    "Cette invitation n'est plus en attente.",
  "platform.errors.invite-too-soon":
    "Une invitation vient d'être envoyée. Réessayez dans {minutes, plural, one {# minute} other {# minutes}}.",
  "platform.errors.pending-invitations-limit":
    "Trop d'invitations sont en attente. Révoquez-en avant d'inviter.",
  "platform.errors.accounts-timeout":
    "La vérification du compte a pris trop de temps. Réessayez.",
  "platform.errors.already-suspended": "Cet organisme est déjà suspendu.",
  "platform.errors.not-suspended": "Cet organisme n'est pas suspendu.",
  "organisations.errors.suspended":
    "Cet organisme est suspendu\u202f: il est en lecture seule.",
  "organisations.errors.quota-exceeded":
    "La limite de cet organisme est atteinte ({limit, number}).",
};

const en = {
  "platform.errors.not-found": "Not found.",
  "platform.errors.forbidden": "Your platform role does not allow this.",
  "platform.errors.sign-in-again": "Sign in again to confirm this change.",
  "platform.errors.already-operator": "This person is already an operator.",
  "platform.errors.last-owner": "The platform must keep at least one owner.",
  "platform.errors.account-not-found": "This account cannot be found.",
  "platform.errors.account-disabled": "This account is disabled.",
  "platform.errors.email-invalid": "This e-mail address is not valid.",
  "platform.errors.role-invalid": "This role does not exist.",
  "platform.errors.email-not-verified": "Verify your e-mail address first.",
  "platform.errors.email-mismatch":
    "This invitation is meant for another address.",
  "platform.errors.invitation-invalid": "This invitation is no longer valid.",
  "platform.errors.invitation-not-pending":
    "This invitation is no longer pending.",
  "platform.errors.invite-too-soon":
    "An invitation was just sent. Try again in {minutes, plural, one {# minute} other {# minutes}}.",
  "platform.errors.pending-invitations-limit":
    "Too many invitations are pending. Revoke some before inviting.",
  "platform.errors.accounts-timeout":
    "Checking the account took too long. Try again.",
  "platform.errors.already-suspended":
    "This organisation is already suspended.",
  "platform.errors.not-suspended": "This organisation is not suspended.",
  "organisations.errors.suspended":
    "This organisation is suspended: it is read-only.",
  "organisations.errors.quota-exceeded":
    "This organisation's limit is reached ({limit, number}).",
};

// The messages of the platform console's refusals, and of a suspended or full
// organisation. `down` deletes exactly the keys `up` created.
const seeds = () => translationSeeds({ fr, en });

export const platformErrors = defineMigration({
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
