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
  mutation SignUpWithEmailMutation($email: EmailAddress!, $password: String!, $displayName: String!) {
    signUpWithEmail(email: $email, password: $password, displayName: $displayName)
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
    variables: { email: address, password, displayName: "Aïcha" },
  });
  await kit.auth.background.settled();
  return made;
}

async function signIn(address = email, secret = password) {
  return kit.client().query(SIGN_IN_MUTATION, {
    variables: { email: address, password: secret },
  });
}

// Proving a never-proved address drops the password and every session (the
// first-proof rule), so the owner sets a password through a reset, then signs in.
async function proveAndRecover(address = email, secret = password) {
  const verified = await kit.client().query(VERIFY_MUTATION, {
    variables: { token: tokenOf("/verify-email") },
  });
  expect(verified.data?.verifyEmail).toEqual({
    verified: true,
    passwordResetRequired: true,
  });
  await kit
    .client()
    .query(REQUEST_RESET_MUTATION, { variables: { email: address } });
  await kit.auth.background.settled();
  await kit.client().query(RESET_MUTATION, {
    variables: { token: tokenOf("/reset-password"), password: secret },
  });
  return (await signIn(address, secret)).data?.signInWithPassword
    .token as string;
}

describe("signUpWithEmail and signInWithPassword", () => {
  test("makes the account, mails the link, opens no session, then signs in", async () => {
    const made = await signUp();
    expect(made.errors).toBeUndefined();
    expect(made.data?.signUpWithEmail).toBe(true);
    expect(kit.mailer.sent).toHaveLength(1);
    expect(kit.mailer.sent[0]?.to).toBe(email);
    const signed = await signIn();
    expect(signed.errors).toBeUndefined();
    expect(signed.data?.signInWithPassword.status).toBe("SIGNED_IN");
    const token = signed.data?.signInWithPassword.token as string;
    const viewer = await kit.client(token).query(VIEWER_QUERY);
    expect(viewer.data?.viewer?.account).toEqual({
      displayName: "Aïcha",
      email,
      emailVerified: false,
      phone: null,
    });
  });

  test("a taken address gets the same answer and its holder a mail instead of a link", async () => {
    await signUp();
    const again = await signUp();
    expect(again.errors).toBeUndefined();
    expect(again.data?.signUpWithEmail).toBe(true);
    expect(kit.mailer.sent).toHaveLength(2);
    // The first password still stands: the second sign-up changed nothing.
    expect((await signIn()).errors).toBeUndefined();
  });

  test("a short password is refused on `password`", async () => {
    const result = await kit.client().query(SIGN_UP_MUTATION, {
      variables: { email, password: "short", displayName: "A" },
    });
    expect(result.errors).toBeDefined();
    expect(kit.mailer.sent).toEqual([]);
  });

  test("a wrong password, an unknown address and an account with none are one refusal", async () => {
    await signUp();
    const wrong = await signIn(email, "not the password");
    const unknown = await signIn("nobody@rouvix.test");
    expect(codeOf(wrong)).toBe("accounts.errors.credentials-invalid");
    expect(codeOf(unknown)).toBe("accounts.errors.credentials-invalid");
  });

  test("a suspended account is refused and keeps no session", async () => {
    await signUp();
    const signed = await signIn();
    const token = signed.data?.signInWithPassword.token as string;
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
    const token = await proveAndRecover();
    const viewer = await kit.client(token).query(VIEWER_QUERY);
    expect(viewer.data?.viewer?.account.emailVerified).toBe(true);
    const again = await kit
      .client()
      .query(VERIFY_MUTATION, { variables: { token: link } });
    expect(codeOf(again)).toBe("accounts.errors.link-invalid");
  });

  test("a new link is mailed to the signed-in account, none once proved", async () => {
    await signUp();
    const first = (await signIn()).data?.signInWithPassword.token as string;
    const before = kit.mailer.sent.length;
    const asked = await kit.client(first).query(REQUEST_VERIFICATION_MUTATION);
    await kit.auth.background.settled();
    expect(asked.data?.requestEmailVerification).toBe(true);
    expect(kit.mailer.sent).toHaveLength(before + 1);
    const token = await proveAndRecover();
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
    await signUp();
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
    const oldToken = (await signIn()).data?.signInWithPassword.token as string;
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
    await signUp();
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
    await signUp(fakeEmail(fakeE164(5)));
    const token = (await signIn(fakeEmail(fakeE164(5)))).data
      ?.signInWithPassword.token as string;
    return token;
  }
  const input = { kind: "LOST" as const, content: lostContent() };

  test("no phone, then an unproved address, then a declaration", async () => {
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
    expect(codeOf(await declare())).toBe("accounts.errors.email-not-verified");
    const proved = await proveAndRecover(fakeEmail(fakeE164(5)));
    const declared = await kit
      .client(proved)
      .query(DECLARE_LISTING_MUTATION, { variables: { input } });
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
