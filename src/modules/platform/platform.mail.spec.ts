import { describe, expect, test } from "bun:test";
import { operatorInvitationMail } from "./platform.mail";

const of = (language: "fr" | "en", inviter: string | null = "<b>Boss</b>") =>
  operatorInvitationMail({
    inviter,
    role: "viewer",
    token: "tok/en+1",
    expiresAt: new Date("2027-01-04T10:00:00Z"),
    uiUrl: "https://app.rouvix.test",
    language,
  });

describe("an operator's invitation mail", () => {
  test("carries the token in the link's fragment only", () => {
    const mail = of("fr");
    const link =
      "https://app.rouvix.test/platform/invitations/accept#tok%2Fen%2B1";
    expect(mail.text).toContain(link);
    expect(mail.html).toContain(link);
    expect(mail.subject).not.toContain("tok");
  });

  test("escapes the inviter's name in the HTML", () => {
    const mail = of("en");
    expect(mail.html).not.toContain("<b>Boss</b>");
    expect(mail.html).toContain("&lt;b&gt;Boss");
    expect(mail.text).toContain("2027-01-04");
  });

  test("names no inviter when there is none", () => {
    expect(of("en", null).text).not.toContain("null");
  });
});
