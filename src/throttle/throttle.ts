// The Throttle port (spec §3): how many reads an address may make. It is passed
// explicitly, never defaulted: src/app.ts chooses the adapter, a spec gives its
// own. A scope is one budget; a key is who it counts (an address).
//
// `visitor-read` counts a public read per address and fails open. The three
// sign-in scopes (src/throttle/sign-in.ts) guard an SMS that costs money and a
// code that opens a session: they fail CLOSED, a counter that cannot answer
// refuses the call. `alert-write` counts the alerts an account saves (per
// account, a day) and fails closed too: a document alert is a guess at a
// found document, and the guesses must stay slow. `claim-write` counts the
// claims an account makes (per account, a day) and fails closed: a claim
// tests an ID document's ending, and parallel tries must stay few.
// `message-write` counts the messages an account sends (per account, an hour)
// and fails closed: a flood of one message to every finder is how a scam starts.
// `handover-write` counts the handover codes an account reissues (per account,
// a day) and fails closed: a new code resets the tries.
// `report-write` counts the message reports an account files (per account, a
// day) and fails closed: a report is a write that can be aimed at one person.
// `organisation-write` counts the organisations an account registers (per
// account, a day) and `verification-write` its verification requests (per
// account, a day): both fail closed, since a registration is open to any
// account and a request puts documents in front of a moderator.
// `credentials-client` and `credentials-email` count the password sign-in, per
// client address then per e-mail address (its sha256). `sign-up-*` and
// `reset-*` count the sign-up and the reset request the same way, each with
// budgets of its own, so spending the sign-in budget on an address (a guesser)
// never locks its holder out of a reset. All fail closed: a guesser or a mail
// bomber meets a bound. `token-client`
// counts the links redeemed (verify, reset) per client address and fails
// closed too.
// `receipt-check` counts the public checks of a loss receipt's token (per
// client address) and fails closed: nobody may try tokens at scale.
export type ThrottleScope =
  | "visitor-read"
  | "sign-in-phone"
  | "sign-in-client"
  | "sign-in-confirm"
  | "sign-in-confirm-phone"
  | "credentials-client"
  | "credentials-email"
  | "sign-up-client"
  | "sign-up-email"
  | "reset-client"
  | "reset-email"
  | "token-client"
  | "alert-write"
  | "claim-write"
  | "message-write"
  | "report-write"
  | "handover-write"
  | "organisation-write"
  | "verification-write"
  | "receipt-check";

export interface ThrottleVerdict {
  allowed: boolean;
  // Whole seconds until the next call would be allowed; 0 when it was.
  retryAfter: number;
}

export interface Throttle {
  // Counts one call of `key` in `scope`.
  take(scope: ThrottleScope, key: string): Promise<ThrottleVerdict>;
}

// Nothing counted: what runs without Redis (development, specs that do not
// throttle).
export const unlimited: Throttle = {
  take: async () => ({ allowed: true, retryAfter: 0 }),
};
