import { requirePlatformAdmin } from "@/auth/guards";
import type { Context } from "@/http/context";
import type { LabelText } from "../models";

// Whether a public list also holds the inactive entries: only the platform
// admin may ask (the guard runs before the read, and only when asked).
export async function includingInactive(
  ctx: Context,
  asked: boolean | null | undefined,
) {
  if (asked !== true) return false;
  await requirePlatformAdmin(ctx);
  return true;
}

// The stored texts as the schema's labels, for the admin's form.
export const localizedLabels = (texts: readonly LabelText[] | undefined) =>
  (texts ?? []).map(({ language, text, origin, needsReview }) => ({
    language,
    label: text,
    origin,
    needsReview,
  }));
