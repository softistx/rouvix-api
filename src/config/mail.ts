// The mail environment's cross-check, run by src/config/env.ts after parsing:
// production needs a real transport (the bumail Mail API key file or an SMTP
// server), never the console mailer that prints mails.
export function assertMailTransport(
  settings: {
    BUMAIL_KEY_FILE?: string | undefined;
    MAIL_URL?: string | undefined;
  },
  production: boolean,
): void {
  if (
    production &&
    settings.BUMAIL_KEY_FILE === undefined &&
    settings.MAIL_URL === undefined
  ) {
    throw new Error(
      "No mail transport in production: set BUMAIL_KEY_FILE (the bumail Mail API key file) or MAIL_URL (an SMTP server).",
    );
  }
}
