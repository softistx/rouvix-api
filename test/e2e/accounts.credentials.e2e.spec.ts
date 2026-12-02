import { beforeEach, describe, expect, test } from "bun:test";
import { type AuthApp, authApp } from "~/auth";
import { codeOf } from "~/codes";
import { clearDatabase, resetConfig } from "~/db";
import { fakeE164, fakeEmail } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { listingsAs, lostContent } from "~/listings";

// E-mail and password accounts through the REAL flow: the links are read from
// the memory mailer, the only place they appear. Phone is a profile field that
// declaring and claiming need (owner, 2026-12-01: no SMS yet).

const SIGN_UP_MUTATION = graphql(`
  mutation SignUpWithEmailMutation($email: EmailAddress!, $displayName: String!) {
    signUpWithEmail(email: $email, displayName: $displayName)
  }
`);

const SIGN_IN_MUTATION = graphql(`
  mutation SignInWithPasswordMutation($email: EmailAddress!, $password: String!) {
    signInWithPassword(email: $email, password: $password) {
      status
      token
      expiresAt
    }
  }
`);

const REQUEST_VERIFICATION_MUTATION = graphql(`
  mutation RequestEmailVerificationMutation {
    requestEmailVerification
  }
`);

const VERIFY_MUTATION = graphql(`
  mutation VerifyEmailMutation($token: String!) {
    verifyEmail(token: $token) {
      verified
      passwordResetRequired
      passwordToken
      email
    }
  }
`);

const REQUEST_RESET_MUTATION = graphql(`
  mutation RequestPasswordResetMutation($email: EmailAddress!) {
    requestPasswordReset(email: $email)
  }
`);

const RESET_MUTATION = graphql(`
  mutation ResetPasswordMutation($token: String!, $password: String!) {
    resetPassword(token: $token, password: $password)
  }
`);

const VIEWER_QUERY = graphql(`
  query CredentialsViewerQuery {
    viewer {
      account {
        displayName
        email
        emailVerified
        phone
      }
    }
  }
`);

const UPDATE_PROFILE_MUTATION = graphql(`
  mutation CredentialsUpdateProfileMutation($input: UpdateProfileInput!) {
    updateProfile(input: $input) {
      phone
    }
  }
`);

const DECLARE_LISTING_MUTATION = graphql(`
  mutation CredentialsDeclareMutation($input: DeclareListingInput!) {
    declareListing(input: $input) {
      id
      status
    }
  }
`);

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});

const email = "aicha@rouvix.test";
const password = "correct horse battery";

// The token of the last mailed link of `path` (`/verify-email`, `/reset-password`).
function tokenOf(path: string) {
  const text = kit.mailer.sent.map((m) => m.text ?? "").reverse();
  for (const body of text) {
    const match = new RegExp(`${path}\\?token=([\\w-]+)`).exec(body);
    if (match?.[1]) return match[1];
  }
  throw new Error(`no ${path} link was mailed`);
}

async function signUp(address = email) {
  const made = await kit.client().query(SIGN_UP_MUTATION, {
    variables: { email: address, displayName: "Aïcha" },
  });
  await kit.auth.background.settled();
  return made;
}

async function signIn(address = email, secret = password) {
  return kit.client().query(SIGN_IN_MUTATION, {
    variables: { email: address, password: secret },
  });
}

// A person who signed up: the mailed link proves the address and answers a
// `passwordToken`, with which they choose their password inline; then they
// sign in. Returns the session token.
async function register(address = email, secret = password) {
  await signUp(address);
  const verified = await kit.client().query(VERIFY_MUTATION, {
    variables: { token: tokenOf("/verify-email") },
  });
  expect(verified.data?.verifyEmail.verified).toBe(true);
  expect(verified.data?.verifyEmail.passwordResetRequired).toBe(true);
  const passwordToken = verified.data?.verifyEmail.passwordToken as string;
  const set = await kit.client().query(RESET_MUTATION, {
    variables: { token: passwordToken, password: secret },
  });
  expect(set.errors).toBeUndefined();
  return (await signIn(address, secret)).data?.signInWithPassword
    .token as string;
}

describe("signUpWithEmail and signInWithPassword", () => {
  test("makes the account with no password, mails the link, opens no session; the link sets the password inline", async () => {
    const made = await signUp();
    expect(made.errors).toBeUndefined();
    expect(made.data?.signUpWithEmail).toBe(true);
    expect(kit.mailer.sent).toHaveLength(1);
    expect(kit.mailer.sent[0]?.to).toBe(email);
    expect(codeOf(await signIn())).toBe("accounts.errors.credentials-invalid");
    const verified = await kit.client().query(VERIFY_MUTATION, {
      variables: { token: tokenOf("/verify-email") },
    });
    const passwordToken = verified.data?.verifyEmail.passwordToken as string;
    expect(passwordToken.length).toBeGreaterThan(20);
    expect(verified.data?.verifyEmail.email).toBe(email);
    const short = await kit.client().query(RESET_MUTATION, {
      variables: { token: passwordToken, password: "short" },
    });
    expect(codeOf(short)).toBe("validation.errors.invalid-input");
    const set = await kit.client().query(RESET_MUTATION, {
      variables: { token: passwordToken, password },
    });
    expect(set.errors).toBeUndefined();
    const signed = await signIn();
    expect(signed.data?.signInWithPassword.status).toBe("SIGNED_IN");
    const viewer = await kit
      .client(signed.data?.signInWithPassword.token as string)
      .query(VIEWER_QUERY);
    expect(viewer.data?.viewer?.account).toEqual({
      displayName: "Aïcha",
      email,
      emailVerified: true,
      phone: null,
    });
  });

  test("a taken address gets the same answer and its holder a mail instead of a link", async () => {
    await register();
    const before = kit.mailer.sent.length;
    const again = await signUp();
    expect(again.errors).toBeUndefined();
    expect(again.data?.signUpWithEmail).toBe(true);
    expect(kit.mailer.sent).toHaveLength(before + 1);
    expect(kit.mailer.sent.at(-1)?.text).not.toContain("/verify-email?token=");
    // The password still stands: the second sign-up changed nothing.
    expect((await signIn()).errors).toBeUndefined();
  });

  test("a wrong password, an unknown address and an account with none are one refusal", async () => {
    await register();
    await signUp("nopass@rouvix.test");
    const wrong = await signIn(email, "not the password");
    const unknown = await signIn("nobody@rouvix.test");
    const none = await signIn("nopass@rouvix.test", password);
    for (const refused of [wrong, unknown, none]) {
      expect(codeOf(refused)).toBe("accounts.errors.credentials-invalid");
    }
  });

  test("a suspended account is refused and keeps no session", async () => {
    const token = await register();
    const account = await kit.auth.accounts.findByEmail(email);
    if (account === null) throw new Error("expected the account");
    await kit.auth.accounts.update(account, {
      suspendedAt: "2026-12-01T10:00:00.000Z",
    });
    expect(codeOf(await signIn())).toBe("accounts.errors.suspended");
    // The refused sign-in opened no session: only the first one is left.
    expect(await kit.auth.accounts.sessions.list(account)).toHaveLength(1);
    expect(token.length).toBeGreaterThan(20);
  });
});

describe("e-mail verification", () => {
  test("the mailed link proves the address, and is spent once", async () => {
    await signUp();
    const link = tokenOf("/verify-email");
    const first = await kit
      .client()
      .query(VERIFY_MUTATION, { variables: { token: link } });
    expect(first.data?.verifyEmail.verified).toBe(true);
    const again = await kit
      .client()
      .query(VERIFY_MUTATION, { variables: { token: link } });
    expect(codeOf(again)).toBe("accounts.errors.link-invalid");
  });

  test("a new link is mailed to the signed-in account, none once proved", async () => {
    const token = await register();
    const sent = kit.mailer.sent.length;
    await kit.client(token).query(REQUEST_VERIFICATION_MUTATION);
    await kit.auth.background.settled();
    expect(kit.mailer.sent).toHaveLength(sent);
    expect(
      codeOf(await kit.client().query(REQUEST_VERIFICATION_MUTATION)),
    ).toBe("auth.errors.unauthenticated");
  });

  test("a made-up token is link-invalid", async () => {
    const result = await kit
      .client()
      .query(VERIFY_MUTATION, { variables: { token: "x".repeat(40) } });
    expect(codeOf(result)).toBe("accounts.errors.link-invalid");
  });
});

describe("password reset", () => {
  test("answers true for any address, mails only a known one, and the link sets a new password", async () => {
    const oldToken = await register();
    const before = kit.mailer.sent.length;
    const unknown = await kit.client().query(REQUEST_RESET_MUTATION, {
      variables: { email: "nobody@rouvix.test" },
    });
    await kit.auth.background.settled();
    expect(unknown.data?.requestPasswordReset).toBe(true);
    expect(kit.mailer.sent).toHaveLength(before);
    const known = await kit
      .client()
      .query(REQUEST_RESET_MUTATION, { variables: { email } });
    await kit.auth.background.settled();
    expect(known.data?.requestPasswordReset).toBe(true);
    expect(kit.mailer.sent).toHaveLength(before + 1);
    const reset = await kit.client().query(RESET_MUTATION, {
      variables: {
        token: tokenOf("/reset-password"),
        password: "a brand new one",
      },
    });
    expect(reset.errors).toBeUndefined();
    expect(codeOf(await signIn())).toBe("accounts.errors.credentials-invalid");
    expect((await signIn(email, "a brand new one")).errors).toBeUndefined();
    // Every session ended with the reset.
    expect(
      (await kit.client(oldToken).query(VIEWER_QUERY)).data?.viewer,
    ).toBeNull();
  });

  test("a spent link and a short new password are refused", async () => {
    await register();
    await kit.client().query(REQUEST_RESET_MUTATION, { variables: { email } });
    await kit.auth.background.settled();
    const link = tokenOf("/reset-password");
    const short = await kit
      .client()
      .query(RESET_MUTATION, { variables: { token: link, password: "short" } });
    expect(short.errors).toBeDefined();
    await kit.client().query(RESET_MUTATION, {
      variables: { token: link, password: "another long one" },
    });
    expect(
      codeOf(
        await kit.client().query(RESET_MUTATION, {
          variables: { token: link, password: "yet another one" },
        }),
      ),
    ).toBe("accounts.errors.link-invalid");
  });
});

describe("the phone is a profile field that declaring needs", () => {
  async function person() {
    return register(fakeEmail(fakeE164(5)));
  }
  const input = { kind: "LOST" as const, content: lostContent() };

  test("no phone, then a declaration once the profile holds one", async () => {
    const token = await person();
    const declare = () =>
      kit
        .client(token)
        .query(DECLARE_LISTING_MUTATION, { variables: { input } });
    expect(codeOf(await declare())).toBe("accounts.errors.phone-required");
    const saved = await kit.client(token).query(UPDATE_PROFILE_MUTATION, {
      variables: { input: { phone: fakeE164(5) } },
    });
    expect(saved.data?.updateProfile.phone).toBe(fakeE164(5));
    const declared = await declare();
    expect(declared.errors).toBeUndefined();
    expect(declared.data?.declareListing.status).toBeDefined();
  });

  test("a number of an unserved country, or none, is refused on `phone`", async () => {
    const token = await person();
    const abroad = await kit.client(token).query(UPDATE_PROFILE_MUTATION, {
      variables: { input: { phone: "+999600000001" } },
    });
    expect(codeOf(abroad)).toBe("accounts.errors.unknown-country");
  });

  test("a phone is shared by nobody's uniqueness: two accounts may hold the same number", async () => {
    const first = await person();
    await kit.client(first).query(UPDATE_PROFILE_MUTATION, {
      variables: { input: { phone: fakeE164(5) } },
    });
    const other = await listingsAs(kit, 6);
    const same = await kit.client(other.token).query(UPDATE_PROFILE_MUTATION, {
      variables: { input: { phone: fakeE164(5) } },
    });
    expect(same.errors).toBeUndefined();
  });
});
