import { beforeEach, describe, expect, test } from "bun:test";
import { type AuthApp, authApp } from "~/auth";
import { codeOf } from "~/codes";
import { clearDatabase, resetConfig } from "~/db";
import { graphql } from "~/generated/graphql";

// Pre-hijack: someone signs up with an address that is not theirs, before its
// owner. Proving an address nobody proved before is the first proof: it drops
// the squatter's password and ends every session (janus `firstProof`).

const SIGN_UP = graphql(`
  mutation HijackSignUpMutation($email: EmailAddress!, $password: String!, $displayName: String!) {
    signUpWithEmail(email: $email, password: $password, displayName: $displayName)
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
    }
  }
`);

const REQUEST_RESET = graphql(`
  mutation HijackRequestResetMutation($email: EmailAddress!) {
    requestPasswordReset(email: $email)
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
  test("the owner's link kills the squatter's password and session", async () => {
    const squat = "the squatter's password";
    await kit.client().query(SIGN_UP, {
      variables: { email: victim, password: squat, displayName: "Squatter" },
    });
    await kit.auth.background.settled();
    const session = (
      await kit
        .client()
        .query(SIGN_IN, { variables: { email: victim, password: squat } })
    ).data?.signInWithPassword.token as string;
    expect(
      (await kit.client(session).query(VIEWER)).data?.viewer?.account.email,
    ).toBe(victim);

    // The owner receives the link at the address and follows it.
    const verified = await kit
      .client()
      .query(VERIFY, { variables: { token: tokenOf("/verify-email") } });
    expect(verified.errors).toBeUndefined();
    expect(verified.data?.verifyEmail).toEqual({
      verified: true,
      passwordResetRequired: true,
    });

    // The squatter's session and password are dead.
    expect((await kit.client(session).query(VIEWER)).data?.viewer).toBeNull();
    expect(
      codeOf(
        await kit
          .client()
          .query(SIGN_IN, { variables: { email: victim, password: squat } }),
      ),
    ).toBe("accounts.errors.credentials-invalid");

    // The owner sets a password of their own through the reset flow.
    await kit.client().query(REQUEST_RESET, { variables: { email: victim } });
    await kit.auth.background.settled();
    const own = "the owner's own password";
    const reset = await kit.client().query(RESET, {
      variables: { token: tokenOf("/reset-password"), password: own },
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
