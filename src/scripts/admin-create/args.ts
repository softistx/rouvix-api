import { normalizePhone } from "@/shared/phone";

export interface AdminCreateArgs {
  email: string;
  name: string;
  phone: string | undefined;
  countryCode: string | undefined;
}

export const USAGE =
  "usage: bun run admin:create <email> [--name <display name>] [--phone <phone>] [--country <ISO code>]";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// The script's arguments, or the reason they are wrong (exit code 2): the
// e-mail address (the login), the optional contact phone in any spelling the
// API accepts, stored as E.164.
export function parseArgs(
  argv: readonly string[],
): { args: AdminCreateArgs } | { error: string } {
  let emailInput: string | undefined;
  let name = "Admin";
  let phoneInput: string | undefined;
  let countryCode: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] as string;
    if (arg === "--name" || arg === "--country" || arg === "--phone") {
      const value = argv[i + 1];
      if (value === undefined) return { error: `${arg} needs a value` };
      i += 1;
      if (arg === "--name") name = value;
      else if (arg === "--phone") phoneInput = value;
      else countryCode = value.toUpperCase();
    } else if (arg.startsWith("--")) {
      return { error: `unknown option ${arg}` };
    } else if (emailInput === undefined) {
      emailInput = arg;
    } else {
      return { error: "one e-mail address only" };
    }
  }
  if (emailInput === undefined)
    return { error: "the e-mail address is missing" };
  const email = emailInput.trim().toLowerCase();
  if (!EMAIL.test(email)) {
    return { error: "the e-mail address is not valid: admin@example.com" };
  }
  const phone =
    phoneInput === undefined ? undefined : normalizePhone(phoneInput);
  if (phone === null) {
    return {
      error: "--phone must be an international number: +237 6 00 00 00 01",
    };
  }
  if (name.trim() === "" || name.length > 120) {
    return { error: "--name is 1 to 120 characters" };
  }
  if (countryCode !== undefined && !/^[A-Z]{2}$/.test(countryCode)) {
    return { error: "--country is an ISO 3166-1 alpha-2 code" };
  }
  return { args: { email, name: name.trim(), phone, countryCode } };
}
