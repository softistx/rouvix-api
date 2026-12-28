// The Throttle port (spec §3): how many reads an address may make. It is passed
// explicitly, never defaulted: src/app.ts chooses the adapter, a spec gives its
// own. A scope is one budget; a key is who it counts (an address).
//
// `visitor-read` counts a public read per address and fails open. Signing in
// is Clavix's, which counts its own sign-ins. `alert-write` counts the alerts an account saves (per
// account, a day) and fails closed too: a document alert is a guess at a
// found document, and the guesses must stay slow. `claim-write` counts the
// claims an account makes (per account, a day) and fails closed: a claim
// tests an ID document's ending, and parallel tries must stay few.
// `message-write` counts the messages an account sends (per account, an hour)
// and fails closed: a flood of one message to every finder is how a scam starts.
// `handover-write` counts the handover codes an account reissues (per account,
// a day) and fails closed: a new code resets the tries.
// `proposal-write` counts the handover places and times an account proposes or
// counters (per account, an hour) and fails closed: each one tells the other
// side.
// `report-write` counts the message reports an account files (per account, a
// day) and fails closed: a report is a write that can be aimed at one person.
// `organisation-write` counts the organisations an account registers (per
// account, a day) and `verification-write` its verification requests (per
// account, a day): both fail closed, since a registration is open to any
// account and a request puts documents in front of a moderator.
// `invitation-write` counts the invitations an account sends (per account, an
// hour) and fails closed: each one mails an address the caller chose.
// `receipt-check` counts the public checks of a loss receipt's token (per
// client address) and fails closed: nobody may try tokens at scale.
// `suggestion-write` counts the photo suggestions an account asks for (per
// account, a day) and fails closed: each one is a paid call out of the day's
// cap that all accounts share. `operator-accept` counts the tries of an
// operator's invitation token (per client address) and fails closed.
export type ThrottleScope =
  | "visitor-read"
  | "alert-write"
  | "claim-write"
  | "message-write"
  | "report-write"
  | "handover-write"
  | "proposal-write"
  | "organisation-write"
  | "verification-write"
  | "invitation-write"
  | "receipt-check"
  | "suggestion-write"
  | "operator-accept";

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
