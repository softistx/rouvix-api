const escapes: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

// A text set into a mail's HTML: it stays text, never markup.
export const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (char) => escapes[char] as string);
