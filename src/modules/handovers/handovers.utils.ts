import { randomInt } from "node:crypto";
import { CODE_DIGITS } from "./handovers.rules";

// A new code: six digits, each position uniform, leading zeros kept.
export const newCode = (): string =>
  String(randomInt(0, 10 ** CODE_DIGITS)).padStart(CODE_DIGITS, "0");
