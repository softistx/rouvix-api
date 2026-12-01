import type { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import type { AppMongo } from "@/config/db";
import type { Now } from "@/shared/dates";
import { isDuplicate } from "@/shared/duplicate-key";
import { invalidInput } from "@/shared/errors";
import { conversationBlocked } from "../conversations.errors";
import { CHAT_PHOTO_KIND } from "../conversations.media";
import type { ConversationDocument } from "./conversations.service";

// How a message is written: the conversation's counter reserved while it is
// open, the message stored (the reservation given back on a failure) and a
// chat photo claimed by one message only.
export class MessageStore {
  constructor(
    private readonly mongo: AppMongo,
    private readonly deps: {
      uploads: {
        upload(
          key: string,
        ): Promise<{ accountId: string; kind: string } | undefined>;
      };
      now: Now;
    },
  ) {}

  // Stores the message the counter was reserved for. A failure gives the
  // reservation back; a photo already on another message (two parallel sends
  // of one key, the unique index) is the invalid photo issue.
  async store(
    viewer: Viewer,
    conversation: ConversationDocument,
    fields: {
      text: string;
      photoKey: string | null;
      flagged: boolean;
      asOrgId: ObjectId | null;
    },
  ) {
    try {
      return await this.mongo.as(viewer.id).db.messages.create({
        conversationId: conversation._id,
        senderId: viewer.id,
        ...fields,
      });
    } catch (error) {
      await this.release(conversation);
      if (isDuplicate(error)) {
        throw invalidInput([
          { path: "photoKey", code: "validation.errors.invalid" },
        ]);
      }
      throw error;
    }
  }

  // Gives back the counter a failed message had reserved.
  private async release(conversation: ConversationDocument) {
    await this.mongo.db.conversations.raw
      .updateOne({ _id: conversation._id }, { $inc: { messageCount: -1 } })
      .catch((error: unknown) =>
        console.error("rouvix-api: message count not released:", error),
      );
  }

  // The counter moves only while the conversation is open: a block that
  // landed first refuses the message.
  async reserve(conversation: ConversationDocument) {
    const now = this.deps.now();
    const row = await this.mongo.db.conversations.raw.findOneAndUpdate(
      { _id: conversation._id, status: "OPEN" },
      {
        $inc: { messageCount: 1 },
        $set: { lastMessageAt: now, updatedAt: now },
      },
      { returnDocument: "after" },
    );
    if (row === null) throw conversationBlocked();
  }

  // A photo key is the sender's own chat upload, on no message yet.
  async photoIsFree(viewer: Viewer, key: string) {
    const upload = await this.deps.uploads.upload(key);
    if (
      upload === undefined ||
      upload.accountId !== viewer.id ||
      upload.kind !== CHAT_PHOTO_KIND
    ) {
      return false;
    }
    return (
      (await this.mongo.db.messages.findFirst({ photoKey: key })) === undefined
    );
  }
}
