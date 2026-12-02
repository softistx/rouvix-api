import type { Viewer } from "@/auth/access";
import type { Auth } from "@/auth/auth";
import type { Background } from "@/shared/background";
import type { Now } from "@/shared/dates";
import { normalizePhone } from "@/shared/phone";
import type { SmsSender } from "@/sms";
import {
  channelUnavailable,
  codeExpired,
  fromJanus,
  invalidPhone,
  suspended,
  unknownCountry,
} from "../accounts.errors";
import { signInPatch } from "../accounts.rules";
import {
  CODE_TTL_MINUTES,
  countryOf,
  packChallenge,
  RESEND_AFTER_SECONDS,
  smsText,
  unpackChallenge,
} from "../accounts.utils";

export type SignInChannel = "SMS" | "EMAIL";
type Language = "fr" | "en";

export interface CodeSent {
  channel: SignInChannel;
  challenge: string;
  resendAfter: number;
  expiresAt: Date;
}

export interface SignInOutcome {
  status: "SIGNED_IN" | "DISPLAY_NAME_REQUIRED";
  token: string;
  expiresAt: Date;
}

// Signs an account in with a code sent to its phone (spec §5.1): sign-in and
// sign-up are one flow, janus issues and checks the code (ten minutes, five
// attempts, one live code per number) and the app sends it, through the
// `SmsSender` port, in the background. The e-mail channel waits for janus (a
// phone-first account has no e-mail its e-mail flows can use).
export class SignInService {
  constructor(
    private readonly auth: Pick<Auth, "accounts">,
    private readonly deps: {
      sms: SmsSender;
      background: Pick<Background, "run">;
      now: Now;
    },
  ) {}

  // The number as janus keeps it, or the refusal: no number in international
  // form, or a country the platform does not serve. Both depend on the typed
  // value alone, so they tell nothing about who holds a number.
  phoneOf(input: string): string {
    const phone = normalizePhone(input);
    if (phone === null) throw invalidPhone();
    if (countryOf(phone) === null) throw unknownCountry(phone);
    return phone;
  }

  // Asks for a code. The answer is the same for a number an account holds, one
  // nobody holds and a suspended account's: janus counts and mints the
  // challenge before looking anybody up (`prepare`), and the lookup, the
  // SMS and the suspended check run in the background. The code is never
  // returned; only the challenge it is checked against.
  async request(input: {
    phone: string;
    channel: SignInChannel;
    language: Language;
  }): Promise<CodeSent> {
    if (input.channel === "EMAIL") throw channelUnavailable();
    const { phone, language } = input;
    const pending = await this.auth.accounts.phoneCode
      .prepare(phone)
      .catch((error: unknown) => {
        throw fromJanus(error);
      });
    this.deps.background.run("sign-in code", async () => {
      const issued = await pending.send();
      // A suspended account is issued a code nobody sends: it cannot sign in.
      if (issued === null) return;
      if (issued.user !== null && issued.user.suspendedAt !== null) return;
      await this.deps.sms.send({
        to: issued.phone,
        text: smsText(issued.code, issued.user?.locale ?? language),
        countryCode: countryOf(issued.phone) ?? "CM",
      });
    });
    return {
      channel: "SMS",
      challenge: packChallenge("sms", pending.challenge),
      resendAfter: RESEND_AFTER_SECONDS,
      expiresAt: new Date(
        this.deps.now().getTime() + CODE_TTL_MINUTES * 60_000,
      ),
    };
  }

  // Checks the code and opens the session. A number nobody held is signed up
  // by janus from the number alone; this sets what a first sign-in sets (the
  // country from the dial code, the language, the display name when given). A
  // new account without a name is told so (`DISPLAY_NAME_REQUIRED`): the
  // session is open and `updateProfile` names it, the code being spent.
  async confirm(input: {
    phone: string;
    code: string;
    challenge: string;
    displayName: string | null;
    language: Language;
  }): Promise<SignInOutcome> {
    const unpacked = unpackChallenge(input.challenge);
    if (unpacked === null) throw codeExpired();
    const signedIn = await this.auth.accounts.phoneCode
      .confirm(unpacked.challenge, input.code)
      .catch((error: unknown) => {
        throw fromJanus(error);
      });
    const { user, session, token } = signedIn;
    const end = async (refusal: Error) => {
      await this.auth.accounts.sessions.revoke(user, session.id);
      return refusal;
    };
    // A challenge is the number's: the one typed with it must be the same.
    if (user.phone !== input.phone) throw await end(codeExpired());
    if (user.suspendedAt !== null) throw await end(suspended());
    const patch = signInPatch(user, input);
    const named =
      Object.keys(patch).length === 0
        ? user
        : await this.auth.accounts.update(user, patch);
    return {
      status: named.name === null ? "DISPLAY_NAME_REQUIRED" : "SIGNED_IN",
      token,
      expiresAt: session.expiresAt,
    };
  }

  // Ends the session the request signed in with; harmless without one.
  async signOut(viewer: Viewer): Promise<boolean> {
    if (viewer.sessionId === undefined) return false;
    return this.auth.accounts.sessions.revoke(viewer, viewer.sessionId);
  }
}
