import { timingSafeEqual } from "node:crypto";

// Two hex hashes of the same length, compared in constant time.
export function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
