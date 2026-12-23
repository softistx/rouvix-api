import { escapeHtml } from "@/shared/html";
import type { MemberRole } from "./models";
import { INVITATION_WORDS, type MailLanguage } from "./organisations.texts";
import { INVITATION_DAYS } from "./organisations.utils";

// The mail of an invitation: subject, text and html. The button opens the UI's
// join page with the code, which is also written out as a fallback.
export function invitationMail(options: {
  organisation: string;
  inviter: string | null;
  role: MemberRole;
  token: string;
  uiUrl: string;
  language: MailLanguage;
}) {
  const words = INVITATION_WORDS[options.language];
  const link = `${options.uiUrl}/organisations/join?code=${encodeURIComponent(options.token)}`;
  const invited = words.invited(options.organisation, options.inviter);
  const role = words.role(options.role);
  const expiry = words.expiry(INVITATION_DAYS);
  return {
    subject: words.subject(options.organisation),
    text: `${invited}\n${role}\n\n${words.action}: ${link}\n\n${words.code}\n${options.token}\n\n${expiry}`,
    html: `<p>${escapeHtml(invited)}</p><p>${escapeHtml(role)}</p><p><a href="${escapeHtml(link)}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#6750a4;color:#ffffff;text-decoration:none">${escapeHtml(words.action)}</a></p><p>${escapeHtml(words.code)}<br><code>${escapeHtml(options.token)}</code></p><p><small>${escapeHtml(expiry)}</small></p>`,
  };
}
