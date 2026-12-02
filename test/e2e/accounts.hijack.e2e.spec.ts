import { beforeEach, describe, expect, test } from "bun:test";
import { type AuthApp, authApp } from "~/auth";
import { codeOf } from "~/codes";
import { clearDatabase, resetConfig } from "~/db";
import { graphql } from "~/generated/graphql";

// Pre-hijack: someone signs up with an address that is not theirs, before its
// owner. Sign-up takes no password, so the squatter has no credential to plant;
// the verification link is a first proof (janus `firstProof`) as a second line.

const SIGN_UP = graphql(`
  mutation HijackSignUpMutation($email: EmailAddress!, $displayName: String!) {
    signUpWithEmail(email: $email, displayName: $displayName)
  }
`);

const SIGN_IN = graphql(`
  mutation HijackSignInMutation($email: EmailAddress!, $password: String!) {
    signInWithPassword(email: $email, password: $password) {
      token
    }
  }
`);

const VERIFY = graphql(`
  mutation HijackVerifyMutation($token: String!) {
    verifyEmail(token: $token) {
      verified
      passwordResetRequired
      passwordToken
    }
  }
`);

const RESET = graphql(`
  mutation HijackResetMutation($token: String!, $password: String!) {
    resetPassword(token: $token, password: $password)
  }
`);

const VIEWER = graphql(`
  query HijackViewerQuery {
    viewer {
      account {
        email
        emailVerified
      }
    }
  }
`);

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});

const victim = "victim@rouvix.test";

function tokenOf(path: string) {
  for (const m of [...kit.mailer.sent].reverse()) {
    const found = new RegExp(`${path}\\?token=([\\w-]+)`).exec(m.text ?? "");
    if (found?.[1]) return found[1];
  }
  throw new Error(`no ${path} link was mailed`);
}

describe("a squatter signs up with the owner's address", () => {
  test("sign-up sets no password, so the squatter opens no session and the owner chooses theirs", async () => {
    await kit.client().query(SIGN_UP, {
      variables: { email: victim, displayName: "Squatter" },
    });
    await kit.auth.background.settled();
    // Nothing to sign in with: the squatter knows no password and can set none
    // without the mailed link, which only the owner receives.
    expect(
      codeOf(
        await kit.client().query(SIGN_IN, {
          variables: { email: victim, password: "guessed password" },
        }),
      ),
    ).toBe("accounts.errors.credentials-invalid");
    expect(
      codeOf(
        await kit.client().query(RESET, {
          variables: { token: "x".repeat(40), password: "squatter password" },
        }),
      ),
    ).toBe("accounts.errors.link-invalid");

    // The owner receives the link at the address and follows it.
    const verified = await kit
      .client()
      .query(VERIFY, { variables: { token: tokenOf("/verify-email") } });
    expect(verified.errors).toBeUndefined();
    expect(verified.data?.verifyEmail.passwordResetRequired).toBe(true);
    const own = "the owner's own password";
    const reset = await kit.client().query(RESET, {
      variables: {
        token: verified.data?.verifyEmail.passwordToken as string,
        password: own,
      },
    });
    expect(reset.errors).toBeUndefined();
    const signed = await kit
      .client()
      .query(SIGN_IN, { variables: { email: victim, password: own } });
    const token = signed.data?.signInWithPassword.token as string;
    const viewer = await kit.client(token).query(VIEWER);
    expect(viewer.data?.viewer?.account.emailVerified).toBe(true);
  });
});
