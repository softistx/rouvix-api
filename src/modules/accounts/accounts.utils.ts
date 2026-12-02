// The countries the platform serves, by dial code: Cameroon first. Another
// country is configuration (spec §5.2), added here until that module exists.
const DIAL_CODES: Readonly<Record<string, string>> = { "+237": "CM" };

// The shortest password: janus's policy (`password.minLength`), the error
// `passwordTooShort` and the `@constraint(minLength: …)` of the SDL's
// passwords, which `accounts.schema.spec.ts` checks against it.
export const PASSWORD_MIN_LENGTH = 8;

// The ISO country of an E.164 number, or null when its dial code is unknown.
export function countryOf(phone: string): string | null {
  const prefix = Object.keys(DIAL_CODES).find((code) => phone.startsWith(code));
  return prefix === undefined ? null : (DIAL_CODES[prefix] ?? null);
}

export type GlobalRole = "USER" | "MODERATOR" | "PLATFORM_ADMIN";

// The roles of an account over the platform: every account is a `USER`; a
// platform admin is a moderator too. Organisation roles are the memberships.
export function rolesOf(held: {
  moderator: boolean;
  platformAdmin: boolean;
}): GlobalRole[] {
  return [
    "USER",
    ...(held.moderator ? (["MODERATOR"] as const) : []),
    ...(held.platformAdmin ? (["PLATFORM_ADMIN"] as const) : []),
  ];
}

// How long a sign-in code lives and how often a new one may be asked, as the
// client is told (janus owns the 10 minutes and the five attempts; the pace of
// asking is the throttle's, `sign-in-phone`).
export const CODE_TTL_MINUTES = 10;
export const RESEND_AFTER_SECONDS = 30;

// The challenge the visitor keeps between asking for a code and typing it: the
// secret janus checks the code against, behind the channel that issued it
// (a challenge belongs to its channel: the wrong one costs an attempt). Opaque
// to the client, which sends it back as it received it; never logged.
export const packChallenge = (channel: "sms", challenge: string) =>
  `${channel}.${challenge}`;

export function unpackChallenge(
  packed: string,
): { channel: "sms"; challenge: string } | null {
  const [channel, ...rest] = packed.split(".");
  const challenge = rest.join(".");
  return channel === "sms" && challenge.length > 0
    ? { channel, challenge }
    : null;
}

// The text of the SMS: the code and its lifetime, nothing else (spec §3: SMS
// carries the sign-in code only). In the account's language when one holds the
// number, else the request's.
export function smsText(code: string, language: "fr" | "en"): string {
  return language === "en"
    ? `${code} is your Rouvix code. It expires in ${CODE_TTL_MINUTES} minutes. Never share it.`
    : `${code} est votre code Rouvix. Il expire dans ${CODE_TTL_MINUTES} minutes. Ne le partagez jamais.`;
}
