import { beforeEach, describe, expect, test } from "bun:test";
import { type AuthApp, authApp } from "~/auth";
import { codeOf } from "~/codes";
import { clearDatabase } from "~/db";
import { accountOf, fakeE164, signedIn } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { codeSentTo, signInWithCode } from "~/sign-in";
import { memoryThrottle } from "~/throttle";

// Phone sign-in through the REAL flow: the code is read from the fake
// SmsSender, which is the only place it ever appears.

const REQUEST_CODE_MUTATION = graphql(`
  mutation RequestSignInCodeMutation($phone: PhoneNumber!, $channel: SignInChannel!) {
    requestSignInCode(phone: $phone, channel: $channel) {
      channel
      challenge
      resendAfter
      expiresAt
    }
  }
`);

const CONFIRM_CODE_MUTATION = graphql(`
  mutation ConfirmSignInCodeMutation(
    $phone: PhoneNumber!
    $code: String!
    $challenge: String!
    $displayName: String
  ) {
    confirmSignInCode(
      phone: $phone
      code: $code
      challenge: $challenge
      displayName: $displayName
    ) {
      status
      token
      expiresAt
    }
  }
`);

const VIEWER_QUERY = graphql(`
  query SignInViewerQuery {
    viewer {
      roles
      account {
        displayName
        phone
        locale
        countryCode
        trustScore
        suspendedAt
      }
    }
  }
`);

const UPDATE_PROFILE_MUTATION = graphql(`
  mutation UpdateProfileMutation($input: UpdateProfileInput!) {
    updateProfile(input: $input) {
      displayName
      locale
    }
  }
`);

const SIGN_OUT_MUTATION = graphql(`
  mutation SignOutMutation {
    signOut
  }
`);

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  kit = authApp();
});

const phone = fakeE164(1);

// Phone-code sign-in serves legacy accounts (no e-mail proved): the number's
// holder is made first, unless `holder` is false.
async function request(n = 1, channel: "SMS" | "EMAIL" = "SMS", holder = true) {
  if (holder) await accountOf(kit, fakeE164(n), undefined, false);
  const result = await kit.client().query(REQUEST_CODE_MUTATION, {
    variables: { phone: fakeE164(n), channel },
  });
  await kit.auth.background.settled();
  return result;
}

describe("requestSignInCode", () => {
  test("answers the challenge and the pace, sends the code by SMS and returns it nowhere", async () => {
    const result = await request();
    expect(result.errors).toBeUndefined();
    const sent = result.data?.requestSignInCode;
    expect(sent).toMatchObject({ channel: "SMS", resendAfter: 30 });
    expect(kit.sms.sent).toHaveLength(1);
    const code = codeSentTo(kit, phone) as string;
    expect(JSON.stringify(result)).not.toContain(code);
    expect(JSON.stringify(result)).not.toContain(phone);
  });

  test("is public, and answers a known and an unknown number alike", async () => {
    const known = await request(1);
    const unknown = await request(2, "SMS", false);
    expect(known.errors).toBeUndefined();
    expect(unknown.errors).toBeUndefined();
    expect(Object.keys(unknown.data?.requestSignInCode ?? {}).sort()).toEqual(
      Object.keys(known.data?.requestSignInCode ?? {}).sort(),
    );
    expect(unknown.data?.requestSignInCode.resendAfter).toBe(
      known.data?.requestSignInCode.resendAfter as number,
    );
    expect(unknown.data?.requestSignInCode.challenge.length).toBe(
      known.data?.requestSignInCode.challenge.length as number,
    );
    // Only the number an account holds is texted.
    expect(kit.sms.sent).toHaveLength(1);
  });

  test("a suspended account gets the same answer and no SMS", async () => {
    const { account } = await signedIn(kit);
    await kit.auth.accounts.update(account, {
      suspendedAt: "2026-11-25T10:00:00.000Z",
    });
    const result = await request();
    expect(result.errors).toBeUndefined();
    expect(result.data?.requestSignInCode.channel).toBe("SMS");
    expect(kit.sms.sent).toEqual([]);
  });

  test("the e-mail channel, a number of no served country and no number are refused", async () => {
    expect(codeOf(await request(1, "EMAIL"))).toBe(
      "accounts.errors.channel-unavailable",
    );
    const abroad = await kit.client().query(REQUEST_CODE_MUTATION, {
      variables: { phone: "+33600000078", channel: "SMS" },
    });
    expect(codeOf(abroad)).toBe("accounts.errors.unknown-country");
    const none = await kit.client().query(REQUEST_CODE_MUTATION, {
      variables: { phone: "not a number", channel: "SMS" },
    });
    expect(none.errors).toBeDefined();
    expect(kit.sms.sent).toEqual([]);
  });
});

describe("the whole sign-in", () => {
  test("a legacy account: request, confirm, a session, no name yet, then updateProfile names it", async () => {
    const signed = await signInWithCode(kit, phone);
    expect(signed.status).toBe("SIGNED_IN");
    const client = kit.client(signed.token);
    const viewer = await client.query(VIEWER_QUERY);
    expect(viewer.data?.viewer).toMatchObject({
      roles: ["USER"],
      account: {
        phone,
        countryCode: "CM",
        locale: "FR",
        trustScore: 50,
        suspendedAt: null,
      },
    });
    const named = await client.query(UPDATE_PROFILE_MUTATION, {
      variables: { input: { displayName: "  Aïcha ", locale: "EN" } },
    });
    expect(named.data?.updateProfile).toEqual({
      displayName: "Aïcha",
      locale: "EN",
    });
  });

  test("a number nobody holds signs nobody up: nothing is sent, nothing is made", async () => {
    await request(7, "SMS", false);
    expect(kit.sms.sent).toEqual([]);
    expect(await kit.auth.accounts.count()).toBe(0);
  });

  test("the same number signs in again as the same account, whatever name it sends", async () => {
    const first = await signInWithCode(kit, phone, { displayName: "Aïcha" });
    const second = await signInWithCode(kit, phone, { displayName: "Other" });
    expect(second.status).toBe("SIGNED_IN");
    expect(second.token).not.toBe(first.token);
    expect(await kit.auth.accounts.count()).toBe(1);
    const viewer = await kit.client(second.token).query(VIEWER_QUERY);
    expect(viewer.data?.viewer?.account.displayName).toBe("Aïcha");
  });

  test("a sixth code for one number in ten minutes is refused by janus, a 429", async () => {
    kit = authApp({ janusCodeThrottle: true });
    for (let i = 0; i < 5; i++) await request();
    const sixth = await request();
    expect(codeOf(sixth)).toBe("throttle.errors.too-many");
    expect(sixth.status).toBe(429);
  });

  test("signOut ends the session the request signed in with", async () => {
    const { token } = await signInWithCode(kit, phone, { displayName: "A" });
    const out = await kit.client(token).query(SIGN_OUT_MUTATION);
    expect(out.data?.signOut).toBe(true);
    const after = await kit.client(token).query(VIEWER_QUERY);
    expect(after.data?.viewer).toBeNull();
    const anonymous = await kit.client().query(SIGN_OUT_MUTATION);
    expect(codeOf(anonymous)).toBe("auth.errors.unauthenticated");
  });
});

describe("confirmSignInCode", () => {
  async function asked() {
    const sent = (await request()).data?.requestSignInCode;
    return {
      challenge: sent?.challenge as string,
      code: codeSentTo(kit, phone) as string,
    };
  }
  const confirm = (v: { code: string; challenge: string; phone?: string }) =>
    kit.client().query(CONFIRM_CODE_MUTATION, {
      variables: {
        phone: v.phone ?? phone,
        code: v.code,
        challenge: v.challenge,
      },
    });

  test("a wrong code says the tries left; five spend the code, the right one too", async () => {
    const { challenge, code } = await asked();
    const wrong = code === "123456" ? "654321" : "123456";
    const first = await confirm({ code: wrong, challenge });
    expect(codeOf(first)).toBe("accounts.errors.code-invalid");
    expect(first.status).toBe(401);
    expect(first.errors?.[0]?.extensions?.["params"]).toEqual({
      attemptsLeft: 4,
    });
    for (let i = 0; i < 4; i++) await confirm({ code: wrong, challenge });
    expect(codeOf(await confirm({ code, challenge }))).toBe(
      "accounts.errors.code-expired",
    );
  });

  test("a code of no six digits is refused before it costs an attempt", async () => {
    const { challenge, code } = await asked();
    const bad = await confirm({ code: "12ab", challenge });
    expect(codeOf(bad)).toBe("validation.errors.invalid-input");
    const good = await confirm({ code, challenge });
    expect(good.errors).toBeUndefined();
  });

  test("a code after its ten minutes is gone", async () => {
    const { challenge, code } = await asked();
    kit.clock.advance(10 * 60_000 + 1000);
    expect(codeOf(await confirm({ code, challenge }))).toBe(
      "accounts.errors.code-expired",
    );
  });

  test("a suspended account that holds a live code cannot use it", async () => {
    const account = await accountOf(kit, phone, "Aïcha", false);
    if (account === null) throw new Error("no account");
    const { challenge, code } = await asked();
    await kit.auth.accounts.update(account, {
      suspendedAt: "2026-11-25T10:00:00.000Z",
    });
    const refused = await confirm({ code, challenge });
    expect(codeOf(refused)).toBe("accounts.errors.suspended");
    expect(refused.status).toBe(403);
    // The first proof of a number ends every session the account had (janus:
    // the number may have been registered by somebody else), and the
    // suspended sign-in's own is revoked: none is left.
    const fresh = await accountOf(kit, phone, undefined, false);
    expect(await kit.auth.accounts.sessions.list(fresh as never)).toEqual([]);
  });
});

describe("the throttles", () => {
  test("a code is counted per address then per number, on the Throttle port, the number as a hash", async () => {
    const throttle = memoryThrottle(100);
    kit = authApp({ throttle });
    await request();
    const keys = throttle.keys();
    expect(keys.filter((k) => k.startsWith("sign-in-client:"))).toHaveLength(1);
    const numbers = keys.filter((k) => k.startsWith("sign-in-phone:"));
    expect(numbers).toHaveLength(1);
    expect(numbers[0]).not.toContain("237");
  });

  test("a spent address budget is a 429 and nothing is sent", async () => {
    kit = authApp({ throttle: memoryThrottle(1, 120) });
    expect((await request(1)).errors).toBeUndefined();
    const refused = await request(2);
    expect(codeOf(refused)).toBe("throttle.errors.too-many");
    expect(refused.status).toBe(429);
    expect(refused.errors?.[0]?.extensions?.["params"]).toEqual({
      retryAfter: 120,
      minutes: 2,
    });
    expect(kit.sms.sent).toHaveLength(1);
  });

  test("the codes tried are counted per address too", async () => {
    const throttle = memoryThrottle(2, 60);
    kit = authApp({ throttle });
    const call = () =>
      kit.client().query(CONFIRM_CODE_MUTATION, {
        variables: {
          phone,
          code: "123456",
          challenge: "sms.nothing-here-at-all",
        },
      });
    await call();
    await call();
    expect(codeOf(await call())).toBe("throttle.errors.too-many");
  });
});
