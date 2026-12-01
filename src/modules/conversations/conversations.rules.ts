import type { FieldIssue } from "@/shared/errors";
import { MAX_MESSAGE_CHARS } from "./models";

// The rules of the chat (spec §5.10), pure.

// The messages of a conversation in which a link or a phone number is refused.
export const GUARDED_MESSAGES = 10;
// A trust score under this is a low-trust account (spec §5.12): links and
// phone numbers are always refused for it.
export const LOW_TRUST = 30;
export const MESSAGES_PAGE = 30;

// What a message is read as: lower case, no accents, one space, so a pattern
// does not depend on how it was typed.
export const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ");

const LINK =
  /(https?:\/\/|www\.|\b(wa\.me|t\.me|bit\.ly|tinyurl\.com)\b|\b[a-z0-9-]{2,}\.(com|net|org|info|biz|xyz|link|ly|io|me|app|co|cm|fr|site|online)\b)/;
const ADDRESS = /\S+@\S+\.\S+/;
const PHONE = /\+?\d[\d\s().-]{6,}\d/g;
const MIN_PHONE_DIGITS = 8;

// Whether the text carries a way to leave the app: a link, an e-mail address
// or a number of eight digits or more (spaces, dots and dashes between them
// do not hide it).
export function containsContact(text: string): boolean {
  const flat = plain(text);
  if (LINK.test(flat) || ADDRESS.test(flat)) return true;
  return (flat.match(PHONE) ?? []).some(
    (run) => run.replace(/\D/g, "").length >= MIN_PHONE_DIGITS,
  );
}

// Whether a message is refused for its contact details: in the first messages
// of a conversation, and always for a low-trust account.
export const refusesContact = (
  text: string,
  sent: number,
  lowTrust: boolean,
): boolean => (lowTrust || sent < GUARDED_MESSAGES) && containsContact(text);

const MONEY_WORDS: readonly RegExp[] = [
  // `wave` alone is a verb: it names the service only with money or its
  // country around it.
  /\bwave (ci|money|cote d'ivoire|senegal)\b|\b(money|argent|fcfa|envoie\w*|vire\w*|paie\w*|paye\w*|payer|transfer\w*|deposit|depose\w*|send|pay)\b.{0,30}\bwave\b/,
  /\b(mobile money|momo|orange money|mtn money|moov money|airtel money|mpesa|m-pesa|western union|moneygram|paypal|cashapp|binance|bitcoin|usdt|crypto)\b/,
  /\b(envoie|envoyez|envoyer|vire|virez|virer|transfere|transferez|transferer|depose|deposez|deposer|paie|paye|payez|payer|rembourse|remboursez)\b.{0,30}\b(argent|somme|frais|fcfa|francs?|euros?|dollars?|credit|recharge|unites?|montant|caution|avance)\b/,
  /\b(argent|somme|frais|caution|recompense|rancon)\b.{0,30}\b(avant|d'abord|d abord|pour (vous )?(envoyer|livrer|expedier|debloquer))\b/,
  /\b(send|sent|wire|transfer|deposit|pay)\b.{0,30}\b(money|cash|fee|fees|funds|payment|deposit|reward|credit|airtime)\b/,
  /\b(money|fees?|payment|deposit|shipping|customs)\b.{0,30}\b(first|upfront|in advance|before)\b/,
  /\b(gift ?cards?|carte cadeau|recharge (orange|mtn|moov))\b/,
];
const AMOUNT =
  /\b\d[\d .,]{0,10}\s?(fcfa|f cfa|cfa|xaf|xof|francs?|euros?|dollars?|usd|eur|k fcfa)\b|[€$]\s?\d|\b\d[\d .,]*\s?[€$]/;

// An amount counts only beside a word that asks for it or sends it: "it cost
// 20 €" is a price, "send 20 €" is a request.
const REQUEST =
  /\b(envoie\w*|vire\w*|paie\w*|paye\w*|payer|depose\w*|transfere\w*|rembours\w*|donne\w*|besoin|faut|reward|recompense|rancon|send|sent|pay|wire|transfer|deposit|give|need|owe|veut|veulent|frais|montant|wants|fee)\b/;

// Whether a message asks for money (fr and en): a mobile-money or transfer
// service named, a verb of sending paired with money, an advance asked
// before the handover, or an amount together with a word that asks for it.
// A false positive costs a warning on a delivered message, a miss costs a
// scam, so the patterns lean wide, but never on a bare amount or a bare verb.
export function asksForMoney(text: string): boolean {
  const flat = plain(text);
  return (
    MONEY_WORDS.some((pattern) => pattern.test(flat)) ||
    (AMOUNT.test(flat) && REQUEST.test(flat))
  );
}

export interface MessageInput {
  text?: string | null | undefined;
  photoKey?: string | null | undefined;
}

// The issues of a message, each on its path under the operation's arguments:
// some text or a photo, the text within the limit.
export function messageIssues(input: MessageInput): FieldIssue[] {
  const text = input.text?.trim() ?? "";
  if (text.length === 0 && !input.photoKey) {
    return [{ path: "text", code: "validation.errors.required" }];
  }
  if (text.length > MAX_MESSAGE_CHARS) {
    return [{ path: "text", code: "validation.errors.too-long" }];
  }
  return [];
}
