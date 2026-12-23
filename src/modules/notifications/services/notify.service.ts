import { ObjectId } from "mongodb";
import type { Auth } from "@/auth/auth";
import type { NotificationKind, Notifier } from "../notifications.catalogue";
import { type PreviewSource, previewOf } from "../notifications.rules";
import { recipientOf } from "../notifications.utils";

// What the other modules announce (matching, chat, claims): the kind, and the
// listing it is about. Nothing else: the notice, the push and the mail are made
// from the kind, so no caller can put a phone number, an ID or a title in one.
export interface NotifyEvent {
  kind: NotificationKind;
  listingId?: string | null | undefined;
}

export interface NotifyDeps {
  notify: Pick<Notifier, "notify" | "preferences">;
  accounts: Pick<Auth["accounts"], "find">;
  // The listing a preview is made from, or undefined for an unknown id.
  listing: (id: ObjectId) => Promise<PreviewSource | undefined>;
  // Clavix's issuer: with the account's id, the recipient.
  issuer: string;
}

// `notify(accountId, event)` (spec §5.6): the one door the other modules call.
// @softistx/notify records the in-app notice and delivers the push and the mail
// in the background, by the account's preferences. An object's title goes into
// the notice only when the account turned previews on and previewOf allows it.
// An unknown account (it was deleted) is told nothing.
export class NotifyService {
  constructor(private readonly deps: NotifyDeps) {}

  async notify(accountId: string, { kind, listingId }: NotifyEvent) {
    if ((await this.deps.accounts.find(accountId)) === null) return null;
    const recipient = recipientOf(this.deps.issuer, accountId);
    const title = listingId
      ? await this.previewFor(accountId, listingId)
      : null;
    return this.deps.notify.notify(recipient, {
      type: kind,
      ref: listingId ?? null,
      data: {
        ...(listingId && { listingId }),
        ...(title && { preview: title }),
      },
    });
  }

  private async previewFor(accountId: string, listingId: string) {
    const recipient = recipientOf(this.deps.issuer, accountId);
    const { showPreviews } = await this.deps.notify.preferences.get(recipient);
    if (!showPreviews) return null;
    const listing = await this.deps.listing(new ObjectId(listingId));
    return listing ? previewOf(listing, accountId) : null;
  }
}
