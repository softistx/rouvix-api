import type { Role } from "@softistx/alxia-operators";
import { escapeHtml } from "@/shared/html";
import { OPERATOR_WORDS, type OperatorLanguage } from "./platform.texts";

// The mail of an operator's invitation. The token travels in the link's
// fragment, which no server and no log receives.
export function operatorInvitationMail(options: {
  inviter: string | null;
  role: Role;
  token: string;
  expiresAt: Date;
  uiUrl: string;
  language: OperatorLanguage;
}) {
  const words = OPERATOR_WORDS[options.language];
  const link = `${options.uiUrl}/platform/invitations/accept#${encodeURIComponent(options.token)}`;
  const invited = words.invited(options.inviter);
  const role = words.role(options.role);
  const expiry = words.expiry(options.expiresAt.toISOString().slice(0, 10));
  return {
    subject: words.subject,
    text: `${invited}\n${role}\n\n${words.action}: ${link}\n\n${expiry}`,
    html: `<p>${escapeHtml(invited)}</p><p>${escapeHtml(role)}</p><p><a href="${escapeHtml(link)}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#6750a4;color:#ffffff;text-decoration:none">${escapeHtml(words.action)}</a></p><p><small>${escapeHtml(expiry)}</small></p>`,
  };
}
