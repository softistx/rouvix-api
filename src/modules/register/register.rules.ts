import { DAY_MS } from "@/shared/dates";
import { type FieldIssue, idsIssue } from "@/shared/errors";
import type { RegisterStatus } from "./models";

// The statuses each operation of the register starts from. A handed-over, a
// transferred and a destroyed item are out of the register's hands: nothing
// changes them any more.
export const FROM: Record<
  "edit" | "publish" | "handOver" | "transfer" | "destroy",
  readonly RegisterStatus[]
> = {
  edit: ["STORED", "PUBLISHED"],
  publish: ["STORED"],
  handOver: ["PUBLISHED"],
  transfer: ["STORED", "PUBLISHED"],
  destroy: ["STORED", "PUBLISHED"],
};

// What a published entry still lets its agents change: where it lies, who
// brought it and the deposit's documents, which no listing carries. Its words
// and photos are its listing's, changed there.
export const PUBLISHED_EDITS = [
  "receivedFrom",
  "storage",
  "documentKeys",
] as const;

export const MAX_PHOTOS = 5;
export const MAX_ENTRY_DOCUMENTS = 5;

// The items an organisation without the badge keeps open at once (owner
// decision pending: assumed, lifted by the verification).
export const MAX_OPEN_UNVERIFIED = 10;

// The day an item was found is not in the future.
export function dateIssues(
  foundAt: Date | undefined,
  today: Date,
): FieldIssue[] {
  return foundAt !== undefined && foundAt.getTime() > today.getTime()
    ? [{ path: "foundAt", code: "validation.errors.out-of-range" }]
    : [];
}

// The photos of an intake or an edit: at most five, each the agent's own
// upload that no entry carries yet, none repeated.
export function photoIssues(
  keys: readonly string[],
  free: ReadonlySet<string>,
): FieldIssue[] {
  const issues: FieldIssue[] = [];
  if (keys.length > MAX_PHOTOS) {
    issues.push({
      path: "photoKeys",
      code: "validation.errors.too-many",
      params: { max: MAX_PHOTOS },
    });
  }
  const seen = new Set<string>();
  keys.forEach((key, i) => {
    const reason = seen.has(key)
      ? "duplicate"
      : free.has(key)
        ? undefined
        : "unknown";
    seen.add(key);
    if (reason !== undefined) {
      issues.push({
        path: `photoKeys.${i}`,
        code: "listings.errors.photo-invalid",
        params: { reason },
      });
    }
  });
  return issues;
}

// The documents of an intake or an edit: at most five, each one that may be
// attached (`free`), none repeated.
export function entryDocumentIssues(
  keys: readonly string[],
  free: ReadonlySet<string>,
): FieldIssue[] {
  const issues: FieldIssue[] = [];
  if (keys.length > MAX_ENTRY_DOCUMENTS) {
    issues.push({
      path: "documentKeys",
      code: "validation.errors.too-many",
      params: { max: MAX_ENTRY_DOCUMENTS },
    });
  }
  const seen = new Set<string>();
  keys.forEach((key, i) => {
    if (seen.has(key) || !free.has(key)) {
      issues.push(
        idsIssue(i, "validation.errors.invalid", undefined, "documentKeys"),
      );
    }
    seen.add(key);
  });
  return issues;
}

// Whether the entry changes only what a published one allows.
export const isPublishedEdit = (changed: readonly string[]) =>
  changed.every((key) => (PUBLISHED_EDITS as readonly string[]).includes(key));

// A range of days that ends before it starts.
export function rangeIssues(
  after: string | null | undefined,
  before: string | null | undefined,
): FieldIssue[] {
  return after && before && before < after
    ? [{ path: "receivedBefore", code: "validation.errors.out-of-range" }]
    : [];
}

// The latest reception whose item may be destroyed at `now`: what
// `destructionDue` says, read the other way, for a query.
export const destructionCutoff = (now: Date, delayDays: number) =>
  new Date(now.getTime() - delayDays * DAY_MS);

// The day a stored item may be destroyed: its reception plus the organisation's
// delay.
export const destructionDue = (receivedAt: Date, delayDays: number) =>
  new Date(receivedAt.getTime() + delayDays * DAY_MS);
