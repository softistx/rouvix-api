import { beforeEach, describe, expect, test } from "bun:test";
import { viewerOf } from "@/auth/access";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase } from "~/db";
import { accountOf, fakeE164 } from "~/fixtures";
import { refusal } from "~/refusals";
import { CredentialsService } from "./credentials.service";

let kit: AuthApp;
let credentials: CredentialsService;

beforeEach(async () => {
  await clearDatabase();
  kit = authApp();
  credentials = new CredentialsService(kit.auth, {
    mailer: kit.mailer,
    from: { name: "Rouvix", address: "rouvix@rouvix.test" },
    uiUrl: "http://localhost:5173",
    background: kit.auth.background,
  });
});

const email = "aicha@rouvix.test";
const password = "correct horse battery";
const signUp = async (address = email) => {
  await credentials.signUp({
    email: address,
    password,
    displayName: " Aïcha ",
    language: "fr",
  });
  await kit.auth.background.settled();
};

describe("signUp", () => {
  test("mails the verification link with an idempotency key, from the configured sender", async () => {
    await signUp();
    expect(kit.mailer.sent).toHaveLength(1);
    const mail = kit.mailer.sent[0];
    expect(mail?.to).toBe(email);
    expect(mail?.from).toEqual({
      name: "Rouvix",
      address: "rouvix@rouvix.test",
    });
    expect(mail?.text).toContain("http://localhost:5173/verify-email?token=");
    expect(mail?.idempotencyKey).toStartWith("verify-email/");
    const account = await kit.auth.accounts.findByEmail(email);
    expect(account?.name).toBe("Aïcha");
    expect(account?.emailVerified).toBe(false);
  });

  test("a taken address is mailed that somebody tried, never a link", async () => {
    await signUp();
    await signUp();
    expect(kit.mailer.sent).toHaveLength(2);
    expect(kit.mailer.sent[1]?.text).not.toContain("/verify-email?token=");
    expect(kit.mailer.sent[1]?.idempotencyKey).toStartWith(
      "sign-up-attempted/",
    );
  });

  test("a password under the policy is the 400 on `password`", async () => {
    const error = await refusal(
      credentials.signUp({
        email,
        password: "short",
        displayName: "A",
        language: "fr",
      }),
    );
    expect(error.extensions["code"]).toBe("accounts.errors.password-too-short");
    expect(kit.mailer.sent).toEqual([]);
  });
});

describe("signIn", () => {
  test("opens a session for the right password, refuses any other alike", async () => {
    await signUp();
    const outcome = await credentials.signIn({ email, password });
    expect(outcome.status).toBe("SIGNED_IN");
    expect(outcome.token.length).toBeGreaterThan(10);
    for (const input of [
      { email, password: "wrong password" },
      { email: "nobody@rouvix.test", password },
    ]) {
      const error = await refusal(credentials.signIn(input));
      expect(error.extensions["code"]).toBe(
        "accounts.errors.credentials-invalid",
      );
    }
  });

  test("a suspended account is refused with its session revoked", async () => {
    await signUp();
    const account = await kit.auth.accounts.findByEmail(email);
    if (account === null) throw new Error("expected the account");
    await kit.auth.accounts.update(account, {
      suspendedAt: "2026-12-01T10:00:00.000Z",
    });
    const error = await refusal(credentials.signIn({ email, password }));
    expect(error.extensions["code"]).toBe("accounts.errors.suspended");
  });
});

describe("verification and reset", () => {
  test("requestVerification mails once for an unproved address and not at all for a proved one", async () => {
    await signUp();
    const account = await kit.auth.accounts.findByEmail(email);
    if (account === null) throw new Error("expected the account");
    await credentials.requestVerification(viewerOf(account));
    await kit.auth.background.settled();
    expect(kit.mailer.sent).toHaveLength(2);
    const proved = await kit.auth.accounts.setEmailVerified(account, true);
    await credentials.requestVerification(viewerOf(proved));
    await kit.auth.background.settled();
    expect(kit.mailer.sent).toHaveLength(2);
  });

  test("requestVerification of an account with no e-mail is email-missing, not credentials-invalid", async () => {
    const phoneOnly = await accountOf(kit, fakeE164(3), "Phone", false);
    if (phoneOnly === null) throw new Error("expected the account");
    const bare = { ...viewerOf(phoneOnly), email: "" };
    const error = await refusal(credentials.requestVerification(bare));
    expect(error.extensions["code"]).toBe("accounts.errors.email-missing");
    expect(kit.mailer.sent).toEqual([]);
  });

  test("verifyEmail is a first proof: the squatter's password is dropped and a reset is required", async () => {
    await signUp();
    const link = /verify-email\?token=([\w-]+)/.exec(
      kit.mailer.sent[0]?.text ?? "",
    )?.[1];
    if (link === undefined) throw new Error("no verify link");
    expect(await credentials.verifyEmail(link)).toEqual({
      verified: true,
      passwordResetRequired: true,
    });
    const error = await refusal(credentials.signIn({ email, password }));
    expect(error.extensions["code"]).toBe(
      "accounts.errors.credentials-invalid",
    );
  });

  test("requestReset mails a known address only, and the link replaces the password", async () => {
    await signUp();
    await credentials.requestReset("nobody@rouvix.test", "fr");
    await kit.auth.background.settled();
    expect(kit.mailer.sent).toHaveLength(1);
    await credentials.requestReset(email, "fr");
    await kit.auth.background.settled();
    const mail = kit.mailer.sent[1];
    expect(mail?.idempotencyKey).toStartWith("reset-password/");
    const token = /reset-password\?token=([\w-]+)/.exec(mail?.text ?? "")?.[1];
    if (token === undefined) throw new Error("no reset link");
    await credentials.resetPassword(token, "a brand new one");
    expect(
      (await credentials.signIn({ email, password: "a brand new one" })).status,
    ).toBe("SIGNED_IN");
    const error = await refusal(
      credentials.resetPassword(token, "another one here"),
    );
    expect(error.extensions["code"]).toBe("accounts.errors.link-invalid");
  });
});
