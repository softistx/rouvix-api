import { type MediaBucket, mediaObjectKey } from "@softistx/alxia-media";
import type { ObjectId } from "mongodb";
import type { AppMongo } from "@/config/db";
import type { ListingsService } from "@/modules/listings";
import type { ReportsService } from "@/modules/moderation";
import { DAY_MS, type Now } from "@/shared/dates";
import { CHAT_PHOTO_FULL, CHAT_PHOTO_KIND } from "../conversations.media";
import { CHAT_DAYS, CHAT_PAGE } from "../conversations.retention";
import type { ConversationDocument } from "./conversations.service";

export interface ConversationsRetentionDeps {
  listings: Pick<ListingsService, "endedBefore" | "dropUpload">;
  reports: Pick<ReportsService, "hasOpenAbout">;
  bucket: Pick<MediaBucket, "delete">;
  now: Now;
  page?: number;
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
    const page = this.deps.page ?? CHAT_PAGE;
    let purged = 0;
    let after: ObjectId | null = null;
    for (;;) {
      const ended = await this.deps.listings.endedBefore(cutoff, after, page);
      const chats = await this.mongo.db.conversations.findMany({
        filter: {
          purgedAt: null,
          listingId: { $in: ended.map(({ _id }) => _id) },
        },
      });
      for (const chat of chats) {
        if (await this.tryPurge(chat)) purged += 1;
      }
      const last = ended.at(-1);
      if (last === undefined || ended.length < page) break;
      after = last._id;
    }
    return purged;
  }

  // One chat, whatever happens to it: a bucket that fails leaves the chat
  // unmarked for the next run and the others go on.
  private async tryPurge(chat: ConversationDocument) {
    try {
      return await this.purgeOne(chat);
    } catch (error) {
      console.error(`rouvix-api: chat ${chat._id} not purged:`, error);
      return false;
    }
  }

  private async purgeOne(chat: ConversationDocument) {
    const listingId = chat.listingId.toHexString();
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
