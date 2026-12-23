import { describe, expect, test } from "bun:test";
import { invitationMail } from "./organisations.mail";

const options = {
  organisation: `Mairie <b>"Akwa" & Co</b>`,
  inviter: "Ada <i>",
  role: "AGENT" as const,
  token: "0123456789abcdef01234567.abc+/=",
  uiUrl: "https://ui.rouvix.test",
  language: "fr" as const,
};
const link =
  "https://ui.rouvix.test/organisations/join?code=0123456789abcdef01234567.abc%2B%2F%3D";

describe("invitationMail", () => {
  test("carries the organisation, inviter, role, link, code and expiry", () => {
    const mail = invitationMail(options);
    expect(mail.subject).toContain(options.organisation);
    for (const part of [
      "Ada <i> vous invite à rejoindre",
      "Votre rôle : agent.",
      link,
      options.token,
      "expire dans 7 jours",
    ])
      expect(mail.text).toContain(part);
    expect(mail.html).toContain(`href="${link}"`);
    expect(mail.html).toContain(`<code>${options.token}</code>`);
  });

  test("escapes the organisation's and the inviter's names in the HTML", () => {
    const { html } = invitationMail(options);
    expect(html).toContain(
      "Mairie &lt;b&gt;&quot;Akwa&quot; &amp; Co&lt;/b&gt;",
    );
    expect(html).toContain("Ada &lt;i&gt;");
    expect(html).not.toContain("<b>");
    expect(html).not.toContain("<i>");
  });

  test("is written in English, without an inviter when no name is known", () => {
    const mail = invitationMail({
      ...options,
      inviter: null,
      role: "ADMIN",
      language: "en",
    });
    expect(mail.text).toStartWith("You are invited to join ");
    expect(mail.text).toContain("Your role: administrator.");
    expect(mail.text).toContain("expires in 7 days");
  });
});
