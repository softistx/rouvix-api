import { type MediaBucket, mediaObjectKey } from "@softistx/alxia-media";
import type { ObjectId } from "mongodb";
import type { AppMongo } from "@/config/db";
import type { ListingsService } from "@/modules/listings";
import type { ReportsService } from "@/modules/moderation";
import { DAY_MS, type Now } from "@/shared/dates";
import { CHAT_PHOTO_FULL, CHAT_PHOTO_KIND } from "../conversations.media";
import {
  CHAT_DAYS,
  CHAT_MAX_PAGES,
  CHAT_PAGE,
  ENDED,
} from "../conversations.retention";
import type { ConversationDocument } from "./conversations.service";

export interface ConversationsRetentionDeps {
  listings: Pick<ListingsService, "find" | "dropUpload">;
  reports: Pick<ReportsService, "hasOpenAbout">;
  bucket: Pick<MediaBucket, "delete">;
  now: Now;
}

// The chat purge (spec §7): the messages of a conversation, and their photos,
// are deleted 90 days after its listing closed, unless a report is open on the
// chat or the listing. The conversation stays, marked `purgedAt`, with no
// message: idempotent, and the conditional mark makes two runs purge it once.
export class ConversationsRetention {
  constructor(
    private readonly mongo: AppMongo,
    private readonly deps: ConversationsRetentionDeps,
  ) {}

  async purge(): Promise<number> {
    const cutoff = new Date(this.deps.now().getTime() - CHAT_DAYS * DAY_MS);
    let purged = 0;
    let after: ObjectId | null = null;
    for (let page = 0; page < CHAT_MAX_PAGES; page += 1) {
      const chats = await this.mongo.db.conversations.findMany({
        filter: {
          purgedAt: null,
          updatedAt: { $lte: cutoff },
          ...(after !== null && { _id: { $gt: after } }),
        },
        sort: { _id: 1 },
        limit: CHAT_PAGE,
      });
      for (const chat of chats) {
        if (await this.purgeOne(chat, cutoff)) purged += 1;
      }
      const last = chats.at(-1);
      if (last === undefined || chats.length < CHAT_PAGE) break;
      after = last._id;
    }
    return purged;
  }

  private async purgeOne(chat: ConversationDocument, cutoff: Date) {
    const listingId = chat.listingId.toHexString();
    const listing = await this.deps.listings.find(listingId);
    if (listing !== undefined) {
      if (!ENDED.includes(listing.status)) return false;
      if ((listing.closedAt ?? listing.updatedAt) > cutoff) return false;
    }
    if (await this.deps.reports.hasOpenAbout(chat._id, listingId)) return false;
    const { messages } = this.mongo.db;
    const photos = await messages.findMany({
      filter: { conversationId: chat._id, photoKey: { $ne: null } },
    });
    for (const { photoKey } of photos) {
      if (photoKey === null) continue;
      await this.deps.bucket.delete({
        key: mediaObjectKey(CHAT_PHOTO_KIND, photoKey, CHAT_PHOTO_FULL),
      });
      await this.deps.listings.dropUpload(photoKey);
    }
    await messages.deleteMany({ conversationId: chat._id });
    return (
      (await this.mongo.db.conversations.updateMany(
        { _id: chat._id, purgedAt: null },
        { purgedAt: this.deps.now() },
      )) > 0
    );
  }
}
