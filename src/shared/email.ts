// An e-mail address as a person other than its holder sees it: the first
// letter of the local part and the domain (`m••••@example.com`). It lets an
// administrator tell two invited addresses apart and reveals neither.
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "•••";
  return `${email.slice(0, 1)}${"•".repeat(Math.min(4, at - 1))}${email.slice(at)}`;
}
