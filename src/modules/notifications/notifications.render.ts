import type { Render } from "@softistx/notify";
import type { NotificationKind } from "./notifications.catalogue";
import { pathOf } from "./notifications.rules";
import { SENTENCES } from "./notifications.texts";
import { languageOf, textOf } from "./notifications.utils";

// A notice worded for its recipient. The title is the kind's fixed sentence:
// it is all a push or a mail says when previews are off. The body is the
// item's title, which `data` holds only for a recipient who turned previews on
// (NotifyService, through previewOf).
//
// The link names the listing in the in-app list, which is the account's own;
// on a locked screen or in a mail it does only with a preview, or for an alert.
export const renderNotice: Render<NotificationKind> = (
  { type, data },
  { locale, channel, preview },
) => {
  const listingId = textOf(data, "listingId") || null;
  const title = textOf(data, "preview");
  const shown = preview && title !== "";
  const linked = listingId !== null && (channel === "inApp" || shown);
  return {
    title: SENTENCES[languageOf(locale)][type],
    ...(shown && { body: `« ${title} »` }),
    href: pathOf(type, linked ? { listingId } : null, listingId),
  };
};
