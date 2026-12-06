import {
  freshEntry,
  type Identity,
  identityOf,
  NO_IDENTITY,
} from "./accounts.utils";

// The longest an identity read from Clavix is kept (owner rule 2026-12-06: the
// app stores no name or photo, it reads them live).
export const IDENTITY_TTL_MS = 5 * 60_000;
const MAX_ENTRIES = 5000;

// What the directory reads Clavix through (the machine client): `null` when
// Clavix knows no such user, a throw when it cannot be reached.
export type IdentityRead = (
  sub: string,
) => Promise<Parameters<typeof identityOf>[0]>;

// A person's identity, read live from Clavix and cached per `sub` for at most
// `IDENTITY_TTL_MS`. A failed read never throws: it logs and answers an empty
// identity (not cached, so the next call tries again).
export interface IdentityDirectory {
  of(sub: string): Promise<Identity>;
  // Drops the cached identity of `sub` (a Clavix profile webhook).
  forget(sub: string): void;
}

export function identityDirectory(ports: {
  read: IdentityRead;
  now: () => number;
  log?: (message: string, error: unknown) => void;
  ttlMs?: number;
}): IdentityDirectory {
  const ttlMs = ports.ttlMs ?? IDENTITY_TTL_MS;
  const log = ports.log ?? ((message, error) => console.error(message, error));
  const cache = new Map<string, { at: number; value: Identity }>();
  return {
    async of(sub) {
      const now = ports.now();
      const hit = freshEntry(cache.get(sub), now, ttlMs);
      if (hit !== undefined) return hit;
      try {
        const value = identityOf(await ports.read(sub));
        if (cache.size >= MAX_ENTRIES) {
          for (const [key, entry] of cache) {
            if (freshEntry(entry, now, ttlMs) === undefined) cache.delete(key);
          }
          if (cache.size >= MAX_ENTRIES) cache.clear();
        }
        cache.set(sub, { at: now, value });
        return value;
      } catch (error) {
        log("clavix identity read failed", error);
        return NO_IDENTITY;
      }
    },
    forget(sub) {
      cache.delete(sub);
    },
  };
}
