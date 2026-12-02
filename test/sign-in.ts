import { clientHeader } from "@/http/csrf";
import type { AuthApp } from "~/auth";
import { accountOf } from "~/fixtures";

// The real phone-code sign-in of a legacy account, as the BFF drives it: ask for a code, read it from the fake
// SmsSender's outbox (the only place it ever appears), confirm it. Plain
// documents over the app's own `fetch`, so any spec can call it; the typed
// documents of the sign-in's own specs are in test/e2e/accounts.sign-in.e2e.spec.ts.
const REQUEST = `mutation ($phone: PhoneNumber!) {
  requestSignInCode(phone: $phone, channel: SMS) { challenge }
}`;
const CONFIRM = `mutation ($phone: PhoneNumber!, $code: String!, $challenge: String!, $displayName: String) {
  confirmSignInCode(phone: $phone, code: $code, challenge: $challenge, displayName: $displayName) {
    status token expiresAt
  }
}`;

interface Answer<T> {
  data?: T;
  errors?: { extensions?: { code?: string } }[];
}

async function post<T>(
  kit: AuthApp,
  query: string,
  variables: object,
): Promise<Answer<T>> {
  const response = await kit.app.fetch(
    new Request("http://localhost/graphql", {
      method: "POST",
      headers: { "content-type": "application/json", [clientHeader]: "spec" },
      body: JSON.stringify({ query, variables }),
    }),
  );
  return (await response.json()) as Answer<T>;
}

// The six digits of the last text sent to `phone`.
export function codeSentTo(kit: AuthApp, phone: string) {
  const sent = kit.sms.sent.filter((m) => m.to === phone.replaceAll(" ", ""));
  const text = sent.at(-1)?.text ?? "";
  return /\b(\d{6})\b/.exec(text)?.[1];
}

export async function signInWithCode(
  kit: AuthApp,
  phone: string,
  options: { displayName?: string } = {},
) {
  // Phone sign-up is gone: the account exists (a legacy account holding the
  // number as its janus phone) before the code is asked.
  await accountOf(kit, phone, options.displayName, false);
  const requested = await post<{
    requestSignInCode: { challenge: string };
  }>(kit, REQUEST, { phone: phone.replaceAll(" ", "") });
  await kit.auth.background.settled();
  const challenge = requested.data?.requestSignInCode.challenge;
  const code = codeSentTo(kit, phone);
  if (challenge === undefined || code === undefined) {
    throw new Error("no code was asked or sent");
  }
  const confirmed = await post<{
    confirmSignInCode: { status: string; token: string; expiresAt: string };
  }>(kit, CONFIRM, {
    phone: phone.replaceAll(" ", ""),
    code,
    challenge,
    displayName: options.displayName ?? null,
  });
  const result = confirmed.data?.confirmSignInCode;
  if (result === undefined)
    throw new Error(
      `the sign-in was refused: ${JSON.stringify(confirmed.errors)}`,
    );
  return { ...result, challenge, code };
}
