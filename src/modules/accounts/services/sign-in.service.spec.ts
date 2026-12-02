import { beforeEach, describe, expect, test } from "bun:test";
import { janus, scryptHasher } from "@softistx/janus";
import { createMongoStores } from "@softistx/janus-mongo";
import { z } from "zod";
import { viewerOf } from "@/auth/access";
import { mongo } from "@/config/db";
import { background } from "@/shared/background";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase } from "~/db";
import { accountOf, fakeE164 } from "~/fixtures";
import { refusal } from "~/refusals";
import { codeSentTo } from "~/sign-in";
import { SignInService } from "./sign-in.service";

let kit: AuthApp;
let signIn: SignInService;

const build = (options?: Parameters<typeof authApp>[0]) => {
  kit = authApp(options);
  signIn = new SignInService(kit.auth, {
    sms: kit.sms,
    background: kit.auth.background,
    now: () => new Date(kit.clock.now()),
  });
};

beforeEach(async () => {
  await clearDatabase();
  build();
});

const ask = async (n: number, language: "fr" | "en" = "fr") => {
  const sent = await signIn.request({
    phone: fakeE164(n),
    channel: "SMS",
    language,
  });
  await kit.auth.background.settled();
  return sent;
};

const confirm = (
  n: number,
  sent: { challenge: string },
  code: string | undefined,
  displayName: string | null = null,
) =>
  signIn.confirm({
    phone: fakeE164(n),
    code: code ?? "000000",
    challenge: sent.challenge,
    displayName,
    language: "fr",
  });

describe("phoneOf", () => {
  test("reads a typed number as E.164, refuses what is no number or no served country", () => {
    expect(signIn.phoneOf("+237 6 00 00 00 01")).toBe(fakeE164(1));
    expect(() => signIn.phoneOf("600000001")).toThrow();
  });

  test("the refusals are the API's, on `phone`", async () => {
    const none = await refusal(
      Promise.resolve().then(() => signIn.phoneOf("x")),
    );
    expect(none.extensions["code"]).toBe("accounts.errors.invalid-phone");
    const abroad = await refusal(
      Promise.resolve().then(() => signIn.phoneOf("+33600000078")),
    );
    expect(abroad.extensions["code"]).toBe("accounts.errors.unknown-country");
  });
});

describe("request", () => {
  test("answers the channel, a challenge, the pace and the expiry, never the code", async () => {
    const sent = await ask(1);
    expect(sent.channel).toBe("SMS");
    expect(sent.challenge).toStartWith("sms.");
    expect(sent.resendAfter).toBe(30);
    expect(sent.expiresAt.getTime()).toBe(
      kit.clock.now().getTime() + 10 * 60_000,
    );
    const code = codeSentTo(kit, fakeE164(1));
    expect(code).toMatch(/^\d{6}$/);
    expect(JSON.stringify(sent)).not.toContain(code as string);
  });

  test("sends one SMS to the number, in the background, in the language asked", async () => {
    const pending = signIn.request({
      phone: fakeE164(1),
      channel: "SMS",
      language: "en",
    });
    await pending;
    await kit.auth.background.settled();
    expect(kit.sms.sent).toHaveLength(1);
    expect(kit.sms.sent[0]).toMatchObject({
      to: fakeE164(1),
      countryCode: "CM",
    });
    expect(kit.sms.sent[0]?.text).toContain("Never share it");
  });

  test("an account is texted in its own language", async () => {
    const account = await accountOf(kit, fakeE164(1));
    if (account === null) throw new Error("no account");
    await kit.auth.accounts.update(account, { locale: "en" });
    await ask(1, "fr");
    expect(kit.sms.sent[0]?.text).toContain("Never share it");
  });

  test("the same answer for a known, an unknown and a suspended number", async () => {
    await accountOf(kit, fakeE164(1));
    const suspended = await accountOf(kit, fakeE164(2));
    if (suspended === null) throw new Error("no account");
    await kit.auth.accounts.update(suspended, {
      suspendedAt: "2026-11-25T10:00:00.000Z",
    });
    const shapes = [];
    for (const n of [1, 2, 3]) {
      const sent = await ask(n);
      shapes.push({
        keys: Object.keys(sent).sort(),
        channel: sent.channel,
        resend: sent.resendAfter,
        length: sent.challenge.length,
      });
    }
    expect(shapes[1]).toEqual(shapes[0]);
    expect(shapes[2]).toEqual(shapes[0]);
  });

  test("a suspended number is sent nothing", async () => {
    const account = await accountOf(kit, fakeE164(2));
    if (account === null) throw new Error("no account");
    await kit.auth.accounts.update(account, {
      suspendedAt: "2026-11-25T10:00:00.000Z",
    });
    await ask(2);
    expect(kit.sms.sent).toEqual([]);
  });

  test("the e-mail channel is not served yet", async () => {
    const error = await refusal(
      signIn.request({ phone: fakeE164(1), channel: "EMAIL", language: "fr" }),
    );
    expect(error.extensions["code"]).toBe(
      "accounts.errors.channel-unavailable",
    );
    expect(kit.sms.sent).toEqual([]);
  });

  test("a provider that fails is logged in the background, the answer is the same", async () => {
    const failing = {
      send: async () => {
        throw new Error("provider down");
      },
    };
    const logged: string[] = [];
    const own = background((line) => logged.push(line));
    const service = new SignInService(kit.auth, {
      sms: failing,
      background: own,
      now: () => new Date(kit.clock.now()),
    });
    const sent = await service.request({
      phone: fakeE164(1),
      channel: "SMS",
      language: "fr",
    });
    await own.settled();
    expect(sent.challenge).toStartWith("sms.");
    expect(logged).toHaveLength(1);
    expect(logged[0]).not.toContain(fakeE164(1));
  });

  test("janus's own count refuses a sixth code for one number in ten minutes", async () => {
    build({ janusCodeThrottle: true });
    for (let i = 0; i < 5; i++) await ask(1);
    const error = await refusal(ask(1));
    expect(error.extensions["code"]).toBe("throttle.errors.too-many");
    expect(error.extensions["http"]).toMatchObject({ status: 429 });
  });
});

describe("confirm", () => {
  test("signs a new number up: an open session, no name yet, the country from the number", async () => {
    const sent = await ask(1);
    const result = await confirm(1, sent, codeSentTo(kit, fakeE164(1)));
    expect(result.status).toBe("DISPLAY_NAME_REQUIRED");
    expect(result.token.length).toBeGreaterThan(20);
    const account = await accountOf(kit, fakeE164(1));
    expect(account).toMatchObject({
      phone: fakeE164(1),
      name: null,
      countryCode: "CM",
      locale: "fr",
      phoneVerified: true,
      trustScore: 50,
      suspendedAt: null,
    });
  });

  test("a new number that gives its name is signed in, named", async () => {
    const sent = await ask(1, "en");
    const result = await signIn.confirm({
      phone: fakeE164(1),
      code: codeSentTo(kit, fakeE164(1)) as string,
      challenge: sent.challenge,
      displayName: "  Aïcha ",
      language: "en",
    });
    expect(result.status).toBe("SIGNED_IN");
    expect(await accountOf(kit, fakeE164(1))).toMatchObject({
      name: "Aïcha",
      locale: "en",
    });
  });

  test("an account that has a name is signed in, and keeps it", async () => {
    await accountOf(kit, fakeE164(1), "Aïcha");
    const sent = await ask(1);
    const result = await confirm(
      1,
      sent,
      codeSentTo(kit, fakeE164(1)),
      "Other",
    );
    expect(result.status).toBe("SIGNED_IN");
    expect(await accountOf(kit, fakeE164(1))).toMatchObject({ name: "Aïcha" });
    expect(await kit.auth.accounts.count()).toBe(1);
  });

  test("an account stored before the phone identifier (name and country set, no proof) signs in", async () => {
    // Made by janus as the skeleton wired it: the phone as a password login
    // (never given a password), name and country required.
    const before = janus({
      user: z.object({
        phone: z.string(),
        name: z.string(),
        locale: z.enum(["fr", "en"]).default("fr"),
        countryCode: z.string(),
        trustScore: z.number().default(50),
        finderBadge: z.boolean().default(false),
        suspendedAt: z.string().nullable().default(null),
        email: z.string().nullable().default(null),
        emailVerifiedAt: z.string().nullable().default(null),
      }),
      password: { login: "phone", normalize: "none" },
      store: createMongoStores(mongo.db),
      hasher: scryptHasher({ cost: 10 }),
    });
    const legacy = await before.create({
      phone: fakeE164(5),
      name: "Aïcha",
      countryCode: "CM",
      trustScore: 70,
      finderBadge: true,
    });
    const sent = await ask(5);
    const result = await confirm(5, sent, codeSentTo(kit, fakeE164(5)));
    expect(result.status).toBe("SIGNED_IN");
    expect(await accountOf(kit, fakeE164(5))).toMatchObject({
      id: legacy.id,
      name: "Aïcha",
      trustScore: 70,
      finderBadge: true,
      phoneVerified: true,
    });
    expect(await kit.auth.accounts.count()).toBe(1);
  });

  test("a wrong code says the tries left, and the fifth spends the code", async () => {
    const sent = await ask(1);
    const good = codeSentTo(kit, fakeE164(1)) as string;
    const wrong = good === "111111" ? "222222" : "111111";
    const first = await refusal(confirm(1, sent, wrong));
    expect(first.extensions["code"]).toBe("accounts.errors.code-invalid");
    expect(first.extensions["params"]).toEqual({ attemptsLeft: 4 });
    for (let i = 0; i < 3; i++) await refusal(confirm(1, sent, wrong));
    const last = await refusal(confirm(1, sent, wrong));
    expect(last.extensions["params"]).toEqual({ attemptsLeft: 0 });
    const spent = await refusal(confirm(1, sent, good));
    expect(spent.extensions["code"]).toBe("accounts.errors.code-expired");
  });

  test("a code works once", async () => {
    const sent = await ask(1);
    const code = codeSentTo(kit, fakeE164(1));
    await confirm(1, sent, code);
    const again = await refusal(confirm(1, sent, code));
    expect(again.extensions["code"]).toBe("accounts.errors.code-expired");
  });

  test("a code ten minutes old is gone", async () => {
    const sent = await ask(1);
    kit.clock.advance(10 * 60_000 + 1000);
    const error = await refusal(confirm(1, sent, codeSentTo(kit, fakeE164(1))));
    expect(error.extensions["code"]).toBe("accounts.errors.code-expired");
  });

  test("a new request spends the earlier code", async () => {
    const first = await ask(1);
    const firstCode = codeSentTo(kit, fakeE164(1));
    await ask(1);
    const error = await refusal(confirm(1, first, firstCode));
    expect(error.extensions["code"]).toBe("accounts.errors.code-expired");
  });

  test("a challenge of no channel, or invented, is code-expired, whoever's number", async () => {
    for (const challenge of ["nothing", "sms.not-a-real-challenge-xxxxxxxx"]) {
      const error = await refusal(confirm(1, { challenge }, "123456"));
      expect(error.extensions["code"]).toBe("accounts.errors.code-expired");
    }
  });

  test("a challenge confirmed with another number is refused and opens no session", async () => {
    const sent = await ask(1);
    const code = codeSentTo(kit, fakeE164(1));
    const error = await refusal(confirm(2, sent, code));
    expect(error.extensions["code"]).toBe("accounts.errors.code-expired");
    const account = await accountOf(kit, fakeE164(1));
    expect(await kit.auth.accounts.sessions.list(account as never)).toEqual([]);
  });

  test("a suspended account cannot sign in: the session it got is revoked", async () => {
    const account = await accountOf(kit, fakeE164(1), "Aïcha");
    if (account === null) throw new Error("no account");
    const sent = await ask(1);
    const code = codeSentTo(kit, fakeE164(1));
    await kit.auth.accounts.update(account, {
      suspendedAt: "2026-11-25T10:00:00.000Z",
    });
    const error = await refusal(confirm(1, sent, code));
    expect(error.extensions["code"]).toBe("accounts.errors.suspended");
    expect(await kit.auth.accounts.sessions.list(account)).toEqual([]);
  });
});

describe("signOut", () => {
  test("ends the session of the viewer, harmless without one", async () => {
    const sent = await ask(1);
    const { token } = await confirm(1, sent, codeSentTo(kit, fakeE164(1)));
    const current = await kit.auth.accounts.authenticate(
      new Request("http://x", {
        headers: { authorization: `Bearer ${token}` },
      }),
    );
    if (current === null) throw new Error("no session");
    const viewer = viewerOf(current.user, current.session);
    expect(await signIn.signOut(viewer)).toBe(true);
    expect(await signIn.signOut(viewer)).toBe(false);
    expect(
      await signIn.signOut({ ...viewer, sessionId: undefined } as never),
    ).toBe(false);
  });
});
