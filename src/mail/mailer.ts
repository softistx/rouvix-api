import { readFileSync } from "node:fs";
import type { Address, Mailer } from "@softistx/mail";
import { createBumailMailer } from "@softistx/mail-bumail";
import { createSmtpMailer } from "@softistx/mail-smtp";
import nodemailer from "nodemailer";
import { createConsoleMailer } from "./console-mailer";

export type MailerSettings = {
  keyFile?: string | undefined;
  bumailUrl: string;
  from: Address;
  mailUrl?: string | undefined;
};

// A bumail service key: only its shape, whether it stands is `sendEmail`'s to
// say. The refusal never quotes the value.
export function readBumailKey(file: string): string {
  let key: string;
  try {
    key = readFileSync(file, "utf8").trim();
  } catch {
    throw new Error(`BUMAIL_KEY_FILE ${file} cannot be read`);
  }
  if (!key.startsWith("bumail_") || /\s/.test(key)) {
    throw new Error(
      `BUMAIL_KEY_FILE ${file} does not hold a bumail service key (bumail_...)`,
    );
  }
  return key;
}

// The server's `Mailer`: the bumail Mail API when BUMAIL_KEY_FILE is set, else
// SMTP when MAIL_URL is set, else the console (mails printed, link tokens
// redacted outside development; production refuses it, src/config/env.ts).
// Wired in `createApp` beside `SmsSender`.
export function serverMailer(settings: MailerSettings): Mailer {
  if (settings.keyFile) {
    return createBumailMailer({
      url: settings.bumailUrl,
      key: readBumailKey(settings.keyFile),
      from: settings.from,
    });
  }
  if (settings.mailUrl) {
    return createSmtpMailer({
      transporter: nodemailer.createTransport(settings.mailUrl),
    });
  }
  return createConsoleMailer();
}
