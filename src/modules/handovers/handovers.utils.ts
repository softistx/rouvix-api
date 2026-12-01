import { randomInt, timingSafeEqual } from "node:crypto";
import { CODE_DIGITS } from "./handovers.rules";

// A new code: six digits, each position uniform, leading zeros kept.
export const newCode = (): string =>
  String(randomInt(0, 10 ** CODE_DIGITS)).padStart(CODE_DIGITS, "0");

// Two hex hashes of the same length, compared in constant time.
export function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

// The viewer's side of a handover.
export const isFinder = (handover: { finderId: string }, accountId: string) =>
  handover.finderId === accountId;
