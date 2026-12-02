import type { Address, Mailer } from "@softistx/mail";
import { serverMailer } from "./mailer";

export type MailEnv = {
  MAIL_FROM: string;
  MAIL_FROM_NAME: string;
  BUMAIL_KEY_FILE?: string | undefined;
  BUMAIL_URL: string;
  MAIL_URL?: string | undefined;
};

// The sender every mail goes out from, and the server's `Mailer` chosen by the
// environment (bumail, SMTP or the console: `serverMailer`), unless `injected`
// stands in for it, as a spec's. `createApp` wires both.
export function mailerFromEnv(
  env: MailEnv,
  injected?: Mailer,
): { mailer: Mailer; from: Address } {
  const from = { name: env.MAIL_FROM_NAME, address: env.MAIL_FROM };
  return {
    from,
    mailer:
      injected ??
      serverMailer({
        keyFile: env.BUMAIL_KEY_FILE,
        bumailUrl: env.BUMAIL_URL,
        from,
        mailUrl: env.MAIL_URL,
      }),
  };
}
