import { foldedPattern, searchWords } from "@softistx/mongo/search";
import { dayOfString } from "@/modules/listings";
import { DAY_MS } from "@/shared/dates";
import type { RegisterStatus } from "./models";
import { destructionCutoff, FROM } from "./register.rules";

// The work that waits for the agents, as `organisationQueues` counts it.
export type RegisterQueue = "WAITING_CLAIM" | "DUE_FOR_DESTRUCTION";

// The entries past the organisation's delay that `destroy` accepts: what the
// queue's count counts and what its list shows.
export const dueForDestruction = (now: Date, delayDays: number) => ({
  status: { $in: [...FROM.destroy] },
  receivedAt: { $lte: destructionCutoff(now, delayDays) },
});

// What the register's list may be narrowed by. The two days are `YYYY-MM-DD`,
// UTC like every `Date` of the module, and both included.
export interface EntryFilter {
  status?: RegisterStatus | null | undefined;
  categoryKey?: string | null | undefined;
  search?: string | null | undefined;
  receivedAfter?: string | null | undefined;
  receivedBefore?: string | null | undefined;
  queue?: RegisterQueue | null | undefined;
}

// A category as a search reads it: its key and its labels, one per language.
export interface LabelledCategory {
  _id: string;
  labels: Readonly<Record<string, string>>;
}

const TEXT_FIELDS = ["title", "receivedFrom", "description"];
const MAX_WORDS = 4;

// Whether something searchable was typed: punctuation alone is a blank search.
export const hasSearch = (typed: string | null | undefined) =>
  searchWords(typed ?? "").length > 0;

// One typed word, found anywhere in a text of the entry, in a label of its
// category, or, for digits, in its number.
function wordClause(word: string, categories: readonly LabelledCategory[]) {
  const pattern = foldedPattern(word);
  const keys = categories
    .filter((category) =>
      Object.values(category.labels).some((label) => pattern.test(label)),
    )
    .map((category) => category._id);
  return {
    $or: [
      ...TEXT_FIELDS.map((field) => ({ [field]: pattern })),
      ...(keys.length > 0 ? [{ categoryKey: { $in: keys } }] : []),
      ...(/^\d+$/.test(word)
        ? [
            {
              $expr: {
                $regexMatch: { input: { $toString: "$number" }, regex: word },
              },
            },
          ]
        : []),
    ],
  };
}

const rangeOf = (asked: EntryFilter) => ({
  ...(asked.receivedAfter && { $gte: dayOfString(asked.receivedAfter) }),
  ...(asked.receivedBefore && {
    $lt: new Date(dayOfString(asked.receivedBefore).getTime() + DAY_MS),
  }),
});

// The filter of the register's list, to be read through `scoped()`. The words
// are ANDed, the first four only; `categories` is what their labels are
// matched against. `queued` is the clause of the queue asked for: it is ANDed,
// so it replaces neither the status nor the received range.
export function entriesFilter(
  asked: EntryFilter,
  categories: readonly LabelledCategory[],
  queued?: object,
) {
  const words = searchWords(asked.search ?? "").slice(0, MAX_WORDS);
  const range = rangeOf(asked);
  const clauses = [
    ...(queued ? [queued] : []),
    ...words.map((word) => wordClause(word, categories)),
  ];
  return {
    ...(asked.status && { status: asked.status }),
    ...(asked.categoryKey && { categoryKey: asked.categoryKey }),
    ...(Object.keys(range).length > 0 && { receivedAt: range }),
    ...(clauses.length > 0 && { $and: clauses }),
  };
}
