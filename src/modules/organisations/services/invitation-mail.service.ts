import type { Address, Mailer } from "@softistx/mail";
import type { IdentityDirectory } from "@/modules/accounts";
import type { Background } from "@/shared/background";
import type { MemberRole } from "../models";
import { invitationMail } from "../organisations.mail";
import type { MailLanguage } from "../organisations.texts";

export type InvitationMailDeps = {
  mailer: Mailer;
  from: Address;
  uiUrl: string;
  identity: IdentityDirectory;
  background: Pick<Background, "run">;
};

export type Invitation = {
  to: string;
  organisation: string;
  // Null when the mail names nobody (an invitation from the platform).
  inviterId: string | null;
  role: MemberRole;
  token: string;
  tokenHash: string;
  language: MailLanguage;
};

// Sends the invitation mail after the invitation is committed, in the
// background: a mail that fails never fails the invitation. An SMTP error may
// quote the recipient or the message, so only its name reaches the log.
export class InvitationMailService {
  constructor(private readonly deps: InvitationMailDeps) {}

  send(invitation: Invitation) {
    const { mailer, from, uiUrl, identity, background } = this.deps;
    background.run("invitation mail", async () => {
      try {
        const inviter =
          invitation.inviterId === null
            ? null
            : ((await identity.of(invitation.inviterId)).name ?? null);
        await mailer.send({
          from,
          to: invitation.to,
          ...invitationMail({ ...invitation, inviter, uiUrl }),
          idempotencyKey: `invitation-${invitation.tokenHash.slice(0, 32)}`,
        });
      } catch (error) {
        const failure = new Error("the mail could not be sent");
        if (error instanceof Error) failure.name = error.name;
        throw failure;
      }
    });
  }
}
