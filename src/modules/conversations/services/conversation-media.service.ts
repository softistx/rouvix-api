import type { Access, Viewer } from "@/auth/access";
import type { AppMongo } from "@/config/db";
import type { Now } from "@/shared/dates";
import { sideOf } from "../conversations.guards";

// The most reads one photo keeps a note of.
export const MAX_PHOTO_VIEWS = 50;

// The rules of the `/media/conversation-photos` kind, for one request: who
// reads a photo. Only the two sides of the conversation that carries it, never
// a visitor. Each
// read that is allowed is noted on the message (spec §8).
export class ConversationMedia {
  constructor(
    private readonly options: {
      viewer: Viewer | null;
      access: Pick<Access, "isOrgAgent">;
      mongo: AppMongo;
      now: Now;
    },
  ) {}

  async mayRead(key: string): Promise<boolean> {
    const { viewer, mongo, now } = this.options;
    if (viewer === null || viewer.suspendedAt !== null) return false;
    const message = await mongo.db.messages.findFirst({ photoKey: key });
    if (message === undefined) return false;
    const conversation = await mongo.db.conversations.findById(
      message.conversationId.toHexString(),
    );
    if (
      conversation === undefined ||
      (await sideOf(this.options.access, viewer, conversation)) === null
    ) {
      return false;
    }
    // One atomic push, the list cut to its last fifty: parallel reads each
    // leave their note.
    await mongo.as(viewer.id).db.messages.update(message._id.toHexString(), {
      $push: {
        photoViews: {
          $each: [{ accountId: viewer.id, at: now() }],
          $slice: -MAX_PHOTO_VIEWS,
        },
      },
    });
    return true;
  }
}
