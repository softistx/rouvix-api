import type { ObjectId } from "mongodb";
import { DAY_MS } from "@/shared/dates";
import type { FieldIssue } from "@/shared/errors";
import { MAX_THANKS_CHARS } from "./models";

// The rules of the handover and the reviews (spec §5.11), pure.

export const CODE_DIGITS = 6;
export const MAX_CODE_ATTEMPTS = 5;
// A handover is planned at most this far ahead, and reviewed within this
// many days after it.
export const MAX_AHEAD_DAYS = 14;
export const REVIEW_DAYS = 14;
// A code confirms until this long after the meeting time, or after it was
// issued when that is later.
export const CODE_VALID_MS = DAY_MS;
// The finder badge: three handovers with an average of four stars or more.
export const BADGE_HANDOVERS = 3;
export const BADGE_AVERAGE = 4;

const CODE = new RegExp(`^\\d{${CODE_DIGITS}}$`);

// The code as typed: digits only, six of them.
export const isCodeShaped = (code: string) => CODE.test(code);

// The issues of a proposed time: in the future and not past the horizon.
export function proposalIssues(at: Date, now: Date): FieldIssue[] {
  if (at.getTime() <= now.getTime()) {
    return [{ path: "at", code: "validation.errors.invalid" }];
  }
  if (at.getTime() > now.getTime() + MAX_AHEAD_DAYS * DAY_MS) {
    return [{ path: "at", code: "validation.errors.invalid" }];
  }
  return [];
}

// Whether the waiting proposal still is the time and place someone saw
// (`safePlaceId` undefined: they named no place that could exist).
export function isSameProposal(
  current: { at: Date; safePlaceId: ObjectId },
  at: Date,
  safePlaceId: ObjectId | undefined,
): boolean {
  return (
    safePlaceId !== undefined &&
    current.at.getTime() === at.getTime() &&
    current.safePlaceId.equals(safePlaceId)
  );
}

// When a code issued now, for a meeting at `meetingAt`, stops confirming.
export const codeExpiry = (meetingAt: Date, now: Date) =>
  new Date(Math.max(meetingAt.getTime(), now.getTime()) + CODE_VALID_MS);

// Whether the code is past its validity (the last instant still confirms). No
// expiry is a code issued before they had one: it never expires.
export const isCodeExpired = (expiresAt: Date | null | undefined, now: Date) =>
  expiresAt instanceof Date && now.getTime() > expiresAt.getTime();

// The issues of a review.
export function reviewIssues(input: {
  stars: number;
  thanks?: string | null | undefined;
}): FieldIssue[] {
  const issues: FieldIssue[] = [];
  if (!Number.isInteger(input.stars) || input.stars < 1 || input.stars > 5) {
    issues.push({ path: "stars", code: "validation.errors.invalid" });
  }
  if ((input.thanks?.trim().length ?? 0) > MAX_THANKS_CHARS) {
    issues.push({ path: "thanks", code: "validation.errors.too-long" });
  }
  return issues;
}

// Whether a review may still be written: within 14 days of the confirmation.
export const reviewOpen = (confirmedAt: Date, now: Date) =>
  now.getTime() - confirmedAt.getTime() <= REVIEW_DAYS * DAY_MS;

// Whether a finder holds the badge: enough confirmed handovers and an average
// of the stars they received high enough. No review yet is no badge.
export function badgeEarned(handovers: number, stars: readonly number[]) {
  if (handovers < BADGE_HANDOVERS || stars.length === 0) return false;
  const average = stars.reduce((sum, one) => sum + one, 0) / stars.length;
  return average >= BADGE_AVERAGE;
}
