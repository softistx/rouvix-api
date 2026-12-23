import {
  type CountryEntry,
  type CountryRegistry,
  countryRegistry,
} from "./config.registry";

// The port to the countries as a request reads them: an in-memory snapshot, so
// that every lookup is synchronous and no request reads the database for it.
export interface CountryDirectory extends CountryRegistry {
  // The country of a number that names no active one (DEFAULT_COUNTRY).
  readonly fallback: string;
  // Resolves once the snapshot has been read at least once, or a first read
  // has failed.
  loaded(): Promise<void>;
  // Reads the countries again. It never rejects: a failed read keeps the last
  // snapshot.
  refresh(): Promise<void>;
}

// A lookup made once the snapshot is `ttlMs` old reads it again behind the
// answer: another instance's `setCountry` is seen within that time.
export function countryDirectory(options: {
  read: () => Promise<readonly CountryEntry[]>;
  fallback: string;
  now: () => number;
  ttlMs?: number;
  onFailure?: (error: unknown) => void;
}): CountryDirectory {
  const { read, now, ttlMs = 60_000 } = options;
  const onFailure =
    options.onFailure ??
    ((error: unknown) => console.error("countries not read", error));
  let snapshot = countryRegistry([]);
  let checkedAt = Number.NEGATIVE_INFINITY;
  // Reads started, and the one the snapshot came from: a read that started
  // earlier never overwrites a later one's.
  let started = 0;
  let applied = 0;
  let pending: Promise<void> | undefined;
  const refresh = async () => {
    const turn = ++started;
    checkedAt = now();
    try {
      const entries = await read();
      if (turn < applied) return;
      applied = turn;
      snapshot = countryRegistry(entries);
    } catch (error) {
      onFailure(error);
    }
  };
  const shared = () => {
    pending ??= refresh().finally(() => {
      pending = undefined;
    });
    return pending;
  };
  const current = () => {
    if (now() - checkedAt >= ttlMs) void shared();
    return snapshot;
  };
  return {
    fallback: options.fallback,
    loaded: async () => {
      if (applied === 0) await shared();
    },
    refresh,
    ofPhone: (phone) => current().ofPhone(phone),
    dialCodeOf: (phone) => current().dialCodeOf(phone),
    isActive: (code) => current().isActive(code),
  };
}
