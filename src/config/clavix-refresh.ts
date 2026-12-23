// When each `sub`'s Clavix profile was last read, per process. The map never
// holds more than `max` entries. A Map keeps insertion order, and a new read
// re-inserts its `sub`, so the first key is always the oldest read.

// A known `sub`'s profile is read again at most once per minute.
export const PROFILE_REFRESH_MS = 60_000;

export const REFRESH_CAP = 1_000;

export function refreshClock(now: () => number, max = REFRESH_CAP) {
  const read = new Map<string, number>();
  const mark = (sub: string) => {
    read.delete(sub);
    read.set(sub, now());
    if (read.size <= max) return;
    const oldest = read.keys().next().value;
    if (oldest !== undefined) read.delete(oldest);
  };
  // Says whether the profile is to be read again, and if so counts it as read.
  const due = (sub: string) => {
    const last = read.get(sub);
    if (last !== undefined && now() - last < PROFILE_REFRESH_MS) return false;
    mark(sub);
    return true;
  };
  return { mark, due, size: () => read.size };
}
