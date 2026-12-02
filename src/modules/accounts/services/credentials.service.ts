import { MailThrottledError } from "@softistx/janus";
import type { Viewer } from "@/auth/access";
import type { Auth } from "@/auth/auth";
import type { Background } from "@/shared/background";
import {
  credentialsInvalid,
  emailMissing,
  fromCredentials,
  suspended,
} from "../accounts.errors";
import { findOrCreateByEmail } from "../accounts.janus";
import { type AccountMailDeps, accountMail } from "../accounts.mail";
import type { SignInOutcome } from "./sign-in.service";

type Language = "fr" | "en";

// Accounts signed up and signed in by e-mail and password (owner, 2026-12-01),
// through janus: the address is the login, proved by a mailed link; a
// forgotten password is replaced through another. Every mail is prepared in
// the request (janus counts the address, looks nobody up) and sent in the
// background, so an answer's time never tells whether an address holds an
// account, and a slow mail server never slows an answer. The answer is the
// same for a new address and a taken one, for a known address and an unknown
// one. Janus throws; `fromCredentials` words the refusals.
export class CredentialsService {
  constructor(
    private readonly auth: Pick<Auth, "accounts">,
    private readonly deps: AccountMailDeps & {
      background: Pick<Background, "run">;
    },
  ) {}

  // Creates the account with no password and mails the verification link, no
  // session: the person chooses a password when they follow the link
  // (`verifyEmail`). An address an account holds gets a "somebody tried to sign
  // up" mail instead, and the same answer. The attempt is counted in the
  // request, the account made in the background.
  async signUp(input: {
    email: string;
    displayName: string;
    language: Language;
  }): Promise<true> {
    const { email, language } = input;
    const name = input.displayName.trim();
    const prepared = await this.auth.accounts.verifyEmail
      .prepare(email)
      .catch((error: unknown) => {
        throw fromCredentials(error);
      });
    this.deps.background.run("sign-up mail", async () => {
      const found = await findOrCreateByEmail(this.auth.accounts, {
        email,
        name,
        locale: language,
      });
      if (found === null) return;
      // Issues only for an unverified active holder: a second sign-up for a
      // still unproved address gets a fresh link, a proved one the notice.
      const issued = await prepared.send();
      if (issued !== null) {
        await accountMail(
          this.deps,
          `verify-email/${crypto.randomUUID()}`,
        ).verifyEmail(issued, { name, locale: language });
        return;
      }
      await accountMail(
        this.deps,
        `sign-up-attempted/${crypto.randomUUID()}`,
      ).signUpAttempted({
        email,
        name: found.account.name ?? email,
        locale: found.account.locale,
      });
    });
    return true;
  }

  // Checks the password and opens the session. An unverified address signs in
  // (it cannot declare or claim: `emailNotVerified`); a suspended account's
  // session is revoked at once.
  async signIn(input: {
    email: string;
    password: string;
  }): Promise<SignInOutcome> {
    const signedIn = await this.auth.accounts
      .signIn({ email: input.email, password: input.password })
      .catch((error: unknown) => {
        throw fromCredentials(error);
      });
    if (signedIn.status !== "signedIn") throw credentialsInvalid();
    const { user, session, token } = signedIn;
    if (user.suspendedAt !== null) {
      await this.auth.accounts.sessions.revoke(user, session.id);
      throw suspended();
    }
    return {
      status: user.name === null ? "DISPLAY_NAME_REQUIRED" : "SIGNED_IN",
      token,
      expiresAt: session.expiresAt,
    };
  }

  // Mails a new verification link to the viewer's own address; nothing for a
  // proved one. Janus counts per account.
  async requestVerification(viewer: Viewer): Promise<true> {
    if (!viewer.email) throw emailMissing();
    if (viewer.emailVerified) return true;
    const prepared = await this.auth.accounts.verifyEmail
      .prepare(viewer.email)
      .catch((error: unknown) => {
        throw fromCredentials(error);
      });
    this.deps.background.run("verification mail", async () => {
      const issued = await prepared.send();
      if (issued === null) return;
      await accountMail(
        this.deps,
        `verify-email/${crypto.randomUUID()}`,
      ).verifyEmail(issued, {
        name: viewer.name ?? viewer.email,
        locale: viewer.locale,
      });
    });
    return true;
  }

  // Redeems the verification link: the address is proved. The link is the
  // address's FIRST proof (`firstProof`): whoever signed up with an address
  // before its owner followed the link loses what they set (password, second
  // factor, every session), so squatting an address gives nothing. Sign-up
  // sets no password, so the owner chooses theirs here, with `passwordToken`.
  async verifyEmail(token: string): Promise<{
    verified: true;
    passwordResetRequired: boolean;
    passwordToken: string | null;
    email: string | null;
  }> {
    const user = await this.auth.accounts.verifyEmail
      .confirm(token, { firstProof: true })
      .catch((error: unknown) => {
        throw fromCredentials(error);
      });
    if (user.hasPassword) {
      return {
        verified: true,
        passwordResetRequired: false,
        passwordToken: null,
        email: null,
      };
    }
    // The link reached the inbox: the holder chooses a password at once, with
    // a reset token janus issues here (nothing is mailed).
    // A throttled address still verified: no token, the page falls back to
    // the mailed reset link.
    const issued = await this.auth.accounts.resetPassword
      .request(user.email)
      .catch((error: unknown) => {
        if (error instanceof MailThrottledError) return null;
        throw fromCredentials(error);
      });
    return {
      verified: true,
      passwordResetRequired: true,
      passwordToken: issued?.token ?? null,
      email: issued === null ? null : user.email,
    };
  }

  // Mails a reset link when an account holds the address; the same answer
  // when none does.
  async requestReset(email: string, language: Language): Promise<true> {
    const prepared = await this.auth.accounts.resetPassword
      .prepare(email)
      .catch((error: unknown) => {
        throw fromCredentials(error);
      });
    this.deps.background.run("reset mail", async () => {
      const issued = await prepared.send();
      if (issued === null) return;
      await accountMail(
        this.deps,
        `reset-password/${crypto.randomUUID()}`,
      ).resetPassword(issued, {
        name: issued.user.name ?? email,
        locale: issued.user.locale ?? language,
      });
    });
    return true;
  }

  // Redeems the reset link: the password is replaced, every session ends, the
  // address is proved (the link reached it). The person signs in next.
  async resetPassword(token: string, password: string): Promise<true> {
    await this.auth.accounts.resetPassword
      .confirm(token, password)
      .catch((error: unknown) => {
        throw fromCredentials(error);
      });
    return true;
  }
}
