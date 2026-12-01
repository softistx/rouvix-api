import { folded } from "@/ocr";

// How many of a number's last characters a claim and a saved alert give.
export const LAST4_LENGTH = 4;

// The characters of a number's end as they are compared: letters and digits,
// upper case, accents and separators dropped; null unless there are exactly
// four. Shared by the alerts (a document alert) and the claims (the proof).
export function last4Key(raw: string): string | null {
  const key = folded(raw).replace(/[^A-Z0-9]/g, "");
  return key.length === LAST4_LENGTH ? key : null;
}
