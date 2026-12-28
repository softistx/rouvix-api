import {
  type BoundRateLimit,
  bindRateLimit,
  defineRateLimit,
} from "@softistx/redis";
import type { Throttle, ThrottleScope, ThrottleVerdict } from "./throttle";

// What a visitor's reads are held to, per address: 120 a minute, 40 at once.
// A page of the app is one or two reads, a map a few more while it pans.
export const limits = {
  "visitor-read": defineRateLimit({
    name: "visitor-read",
    key: (p: { key: string }) => p.key,
    limit: 120,
    per: 60_000,
    burst: 40,
  }),
  // The alerts one account saves: 20 a day, 10 at once. A document alert tests
  // a name and an ending against the found documents, so rotating guesses
  // must stay slow (spec §5.8).
  "alert-write": defineRateLimit({
    name: "alert-write",
    key: (p: { key: string }) => p.key,
    limit: 20,
    per: 86_400_000,
    burst: 10,
  }),
  // The claims one account makes: 15 a day, 6 at once. A claim on an ID
  // document compares an ending, so parallel tries must stay few (spec §5.9;
  // the lock of three failed proofs is the other bound).
  "claim-write": defineRateLimit({
    name: "claim-write",
    key: (p: { key: string }) => p.key,
    limit: 15,
    per: 86_400_000,
    burst: 6,
  }),
  // The messages one account sends: 120 an hour, 15 at once. A scammer's
  // first move is a flood of the same message to every finder, so the hour
  // is the bound and the burst the guard against a script (spec §5.10).
  "message-write": defineRateLimit({
    name: "message-write",
    key: (p: { key: string }) => p.key,
    limit: 120,
    per: 3_600_000,
    burst: 15,
  }),
  // The message reports one account files: 30 a day, 10 at once. A report is
  // cheap to file and can be aimed at one person, so the day is the bound.
  "report-write": defineRateLimit({
    name: "report-write",
    key: (p: { key: string }) => p.key,
    limit: 30,
    per: 86_400_000,
    burst: 10,
  }),
  // The handover codes one claimant reissues: 10 a day, 5 at once. A new code
  // resets the five tries, so reissuing must stay rare.
  "handover-write": defineRateLimit({
    name: "handover-write",
    key: (p: { key: string }) => p.key,
    limit: 10,
    per: 86_400_000,
    burst: 5,
  }),
  // The proposals and counter-proposals one account sends: 20 an hour, 10 at
  // once. Each one notifies the other side of the handover.
  "proposal-write": defineRateLimit({
    name: "proposal-write",
    key: (p: { key: string }) => p.key,
    limit: 20,
    per: 3_600_000,
    burst: 10,
  }),
  // The organisations one account registers: 5 a day, 3 at once. Anyone may
  // register one, so the day bounds the squatting of names and slugs.
  "organisation-write": defineRateLimit({
    name: "organisation-write",
    key: (p: { key: string }) => p.key,
    limit: 5,
    per: 86_400_000,
    burst: 3,
  }),
  // The verification requests one account sends: 5 a day, 3 at once. Each
  // one puts documents in front of a moderator, so it must stay rare.
  "verification-write": defineRateLimit({
    name: "verification-write",
    key: (p: { key: string }) => p.key,
    limit: 5,
    per: 86_400_000,
    burst: 3,
  }),
  // The invitations one account sends: 20 an hour, 10 at once. Each one mails
  // an address the caller chose.
  "invitation-write": defineRateLimit({
    name: "invitation-write",
    key: (p: { key: string }) => p.key,
    limit: 20,
    per: 3_600_000,
    burst: 10,
  }),
  // The loss receipts one address checks: 30 per 15 minutes, 10 at once. The
  // token is 256 random bits, so the bound is about load and enumeration of
  // references, not about a guess succeeding (spec §5.14).
  "receipt-check": defineRateLimit({
    name: "receipt-check",
    key: (p: { key: string }) => p.key,
    limit: 30,
    per: 900_000,
    burst: 10,
  }),
  // The photo suggestions one account asks for: 20 a day, 5 at once. The day's
  // cap of calls to Claude is the platform's, so no account may spend it alone.
  "suggestion-write": defineRateLimit({
    name: "suggestion-write",
    key: (p: { key: string }) => p.key,
    limit: 20,
    per: 86_400_000,
    burst: 5,
  }),
  "operator-accept": defineRateLimit({
    name: "operator-accept",
    key: (p: { key: string }) => p.key,
    limit: 20,
    per: 900_000,
    burst: 5,
  }),
};

// The scopes that refuse when the counter cannot answer.
export const failClosed: ReadonlySet<ThrottleScope> = new Set([
  "alert-write",
  "claim-write",
  "message-write",
  "report-write",
  "handover-write",
  "proposal-write",
  "organisation-write",
  "verification-write",
  "invitation-write",
  "receipt-check",
  "suggestion-write",
  "operator-accept",
]);
// What a refused-for-an-outage call is told to wait, in seconds.
const OUTAGE_WAIT = 30;

type Counter = Pick<BoundRateLimit<{ key: string }>, "consume">;

// How long a counting may take before the call goes through uncounted.
const TIMEOUT_MS = 200;
const LOG_EVERY_MS = 60_000;

// The Throttle over `@softistx/redis` rate limits. A visitor's read fails open
// (spec §3: "fail closed for sign-in codes, open elsewhere"): Redis down, slow
// or refusing lets the read through, so a Redis outage never takes the public
// search down with it.
export function redisThrottle(
  counters: Record<ThrottleScope, Counter>,
  options: { log?: (line: string) => void; now?: () => number } = {},
): Throttle {
  const { log = console.error, now = Date.now } = options;
  let loggedAt = Number.NEGATIVE_INFINITY;
  return {
    async take(scope, key): Promise<ThrottleVerdict> {
      try {
        const result = await counters[scope].consume({ key }, 1, {
          timeoutMs: TIMEOUT_MS,
        });
        return {
          allowed: result.allowed,
          retryAfter: Math.ceil(result.retryAfter / 1000),
        };
      } catch (error) {
        // Once a minute at most: an outage must not flood the log.
        if (now() - loggedAt >= LOG_EVERY_MS) {
          loggedAt = now();
          log(
            `throttle ${failClosed.has(scope) ? "closed" : "open"}: ${scope} not counted (${error instanceof Error ? error.name : "error"})`,
          );
        }
        return failClosed.has(scope)
          ? { allowed: false, retryAfter: OUTAGE_WAIT }
          : { allowed: true, retryAfter: 0 };
      }
    },
  };
}

// The adapter over a Redis client, the limits bound by hand (no prefix).
export function boundCounters(
  client: Parameters<typeof bindRateLimit>[0],
): Record<ThrottleScope, Counter> {
  return {
    "visitor-read": bindRateLimit(client, limits["visitor-read"]),
    "alert-write": bindRateLimit(client, limits["alert-write"]),
    "claim-write": bindRateLimit(client, limits["claim-write"]),
    "message-write": bindRateLimit(client, limits["message-write"]),
    "report-write": bindRateLimit(client, limits["report-write"]),
    "handover-write": bindRateLimit(client, limits["handover-write"]),
    "proposal-write": bindRateLimit(client, limits["proposal-write"]),
    "organisation-write": bindRateLimit(client, limits["organisation-write"]),
    "verification-write": bindRateLimit(client, limits["verification-write"]),
    "invitation-write": bindRateLimit(client, limits["invitation-write"]),
    "receipt-check": bindRateLimit(client, limits["receipt-check"]),
    "suggestion-write": bindRateLimit(client, limits["suggestion-write"]),
    "operator-accept": bindRateLimit(client, limits["operator-accept"]),
  };
}
