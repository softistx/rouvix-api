import { janusMail } from "@softistx/janus-mail";
import type { Address, Mailer } from "@softistx/mail";

// What the mails of the credentials flows need: the port, the sender and the
// UI's base URL their links start with (`${uiUrl}/verify-email?token=…`,
// `${uiUrl}/reset-password?token=…`: the UI's token pages; `${uiUrl}/forgot-password`
// asks a reset link).
export interface AccountMailDeps {
  mailer: Mailer;
  from: Address;
  uiUrl: string;
}

// janus's mails (English and French), sent through the `Mailer` port with one
// idempotency key: a logical mail names its key, so a retried send never
// delivers it twice. The key is never the token.
export function accountMail(deps: AccountMailDeps, idempotencyKey: string) {
  const base = deps.uiUrl.replace(/\/+$/, "");
  const mailer: Mailer = {
    send: (message) => deps.mailer.send({ ...message, idempotencyKey }),
  };
  return janusMail({
    mailer,
    from: deps.from,
    brand: "Rouvix",
    links: {
      verifyEmail: (token) =>
        `${base}/verify-email?token=${encodeURIComponent(token)}`,
      resetPassword: (token) =>
        `${base}/reset-password?token=${encodeURIComponent(token)}`,
      secureAccount: () => `${base}/settings`,
      // The "somebody tried to sign up" mail: the owner may have lost the
      // password, so its button opens the reset request.
      getStarted: () => `${base}/forgot-password`,
    },
  });
}
