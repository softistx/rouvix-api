import { describe, expect, test } from "bun:test";
import { createMemoryMailer, MailFailure } from "@softistx/mail";
import { background } from "@/shared/background";
import { InvitationMailService } from "./invitation-mail.service";

const invitation = {
  to: "guest@rouvix.test",
  organisation: "Mairie Akwa",
  inviterId: "inviter",
  role: "AGENT" as const,
  token: "0123456789abcdef01234567.secret",
  tokenHash: "a".repeat(64),
  language: "en" as const,
};

function setup(name: string | null) {
  const mailer = createMemoryMailer();
  const lines: string[] = [];
  const running = background((line) => lines.push(line));
  const service = new InvitationMailService({
    mailer,
    from: "rouvix@rouvix.test",
    uiUrl: "https://ui.rouvix.test",
    identity: {
      of: async () => ({ name }) as never,
    } as never,
    background: running,
  });
  return { mailer, lines, running, service };
}

describe("InvitationMailService", () => {
  test("mails the invited address, naming the inviter", async () => {
    const { mailer, running, service } = setup("Ada");
    service.send(invitation);
    await running.settled();
    expect(mailer.sent).toHaveLength(1);
    const sent = JSON.stringify(mailer.sent[0]);
    expect(sent).toContain("guest@rouvix.test");
    expect(sent).toContain("Ada invites you to join Mairie Akwa");
  });

  test("a failed send logs neither the address nor the token", async () => {
    const { mailer, lines, running, service } = setup(null);
    mailer.failNext(
      new MailFailure(`refused ${invitation.to} ${invitation.token}`),
    );
    service.send(invitation);
    await running.settled();
    expect(lines).toEqual([
      "rouvix-api: invitation mail failed in the background: MailFailure: the mail could not be sent",
    ]);
  });
});
