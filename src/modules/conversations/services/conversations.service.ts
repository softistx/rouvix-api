import { isObjectIdString, type ReadDocumentOf } from "@softistx/mongo";
import type { ObjectId } from "mongodb";
import type { Access, Viewer } from "@/auth/access";
import type { AppMongo } from "@/config/db";
import type { NotifyService } from "@/modules/notifications";
import type { Now } from "@/shared/dates";
import { isDuplicate } from "@/shared/duplicate-key";
import { invalidInput } from "@/shared/errors";
import { toConnection } from "@/shared/pagination";
import {
  blockedContent,
  conversationBlocked,
  notParticipant,
} from "../conversations.errors";
import { partyAcross, sideOf } from "../conversations.guards";
import type { Directory, TrustScores } from "../conversations.janus";
import {
  asksForMoney,
  MESSAGES_PAGE,
  type MessageInput,
  messageIssues,
  refusesContact,
} from "../conversations.rules";
import { anonymousName } from "../conversations.texts";
import type { conversations, messages } from "../models";
import {
  ConversationReports,
  type MessageReportSink,
} from "./conversation-reports.service";
import { MessageStore } from "./message-store.service";

export type ConversationDocument = ReadDocumentOf<typeof conversations>;
export type MessageDocument = ReadDocumentOf<typeof messages>;

export interface ConversationsDeps {
  directory: Directory;
  // The upload row of a chat photo's key (the listings module's).
  uploads: {
    upload(
      key: string,
    ): Promise<{ accountId: string; kind: string } | undefined>;
  };
  trust: TrustScores;
  // The moderators' queue the reports on messages go to (moderation's).
  reports: MessageReportSink;
  // Who works in an organisation (janus), and the organisations a viewer works
  // in and what the other side may read of one: its name and its badge.
  access: Pick<Access, "isOrgAgent">;
  organisations: {
    idsOf(viewer: Viewer): Promise<ObjectId[]>;
    publicOf(
      id: ObjectId,
    ): Promise<{ name: string; verified: boolean } | undefined>;
  };
  notifier: Pick<NotifyService, "notify">;
  background: { run(name: string, task: () => Promise<unknown>): void };
  now: Now;
}

// The accepted claim a conversation is opened for.
export interface AcceptedClaim {
  _id: ObjectId;
  listingId: ObjectId;
  claimantId: string;
}

// The masked chat of an accepted claim (spec §5.10). One conversation per
// claim; the two sides see a display name and a photo only, never an id or a
// phone number of the other. Links and phone numbers are refused in the first messages and
// always for a low-trust account; a message that asks for money is delivered
// with a warning for the other side and opens a report. A blocked conversation
// takes no message from either side. Who may read a conversation is the
// guard's, asked before any call here that reads.
export class ConversationsService {
  private readonly reports: ConversationReports;
  private readonly messageStore: MessageStore;

  constructor(
    private readonly mongo: AppMongo,
    private readonly deps: ConversationsDeps,
  ) {
    this.reports = new ConversationReports(deps.reports);
    this.messageStore = new MessageStore(mongo, deps);
  }

  find(id: string) {
    return isObjectIdString(id)
      ? this.mongo.db.conversations.findById(id)
      : undefined;
  }

  // The side the viewer is on (see `sideOf`), or null for an outsider.
  sideOf(viewer: Viewer, conversation: ConversationDocument) {
    return sideOf(this.deps.access, viewer, conversation);
  }

  // The viewer's conversations, the latest first: their own, and those of the
  // organisations they work in.
  async mine(viewer: Viewer) {
    const orgIds = await this.deps.organisations.idsOf(viewer);
    return this.mongo.db.conversations.findMany({
      filter: {
        $or: [
          { finderId: viewer.id, orgId: null },
          { claimantId: viewer.id },
          ...(orgIds.length > 0 ? [{ orgId: { $in: orgIds } }] : []),
        ],
      },
      limit: 50,
      sort: { updatedAt: -1 },
    });
  }

  // The claims, among `claimIds`, that already have a conversation.
  async openedClaims(claimIds: ObjectId[]) {
    const rows = await this.mongo.db.conversations.findMany({
      filter: { claimId: { $in: claimIds } },
      limit: claimIds.length,
    });
    return new Set(rows.map((row) => row.claimId.toHexString()));
  }

  // The conversation of an accepted claim, opened once whatever the races: a
  // second call answers the first one's. `finderId` is who accepted it;
  // `orgId` the organisation whose register the listing is in, if any.
  async open(finderId: string, claim: AcceptedClaim, orgId: ObjectId | null) {
    try {
      return await this.mongo.as(finderId).db.conversations.create({
        listingId: claim.listingId,
        claimId: claim._id,
        finderId,
        claimantId: claim.claimantId,
        orgId,
      });
    } catch (error) {
      if (!isDuplicate(error)) throw error;
      const existing = await this.mongo.db.conversations.findFirst({
        claimId: claim._id,
      });
      if (existing === undefined) throw error;
      return existing;
    }
  }

  // A page of messages, the latest first.
  async messages(
    conversation: ConversationDocument,
    page: { first?: number | null; after?: string | null },
  ) {
    const filter = { conversationId: conversation._id };
    const [items, total] = await Promise.all([
      this.mongo.db.messages.paginateByCursor({
        filter,
        limit: page.first ?? MESSAGES_PAGE,
        after: page.after ?? null,
        orderBy: "createdAt",
        direction: "desc",
      }),
      this.mongo.db.messages.count(filter),
    ]);
    return toConnection(page.after, items, total);
  }

  // What the viewer may know of the other side: a display name, a badge, and
  // the version of the photo served at the conversation's own address. The
  // claimant of an organisation's item sees the organisation's name and its
  // verified badge, never the agent's account or photo; the organisation's
  // agents see the claimant's display name and photo.
  async otherSide(
    viewer: Viewer,
    conversation: ConversationDocument,
  ): Promise<{
    displayName: string;
    finderBadge: boolean;
    pictureVersion: string | null;
  }> {
    const party = await partyAcross(
      await this.sideOf(viewer, conversation),
      conversation,
      (id) => this.deps.organisations.publicOf(id),
    );
    if ("organisation" in party) {
      const { name, verified } = party.organisation;
      return {
        displayName: name,
        finderBadge: verified,
        pictureVersion: null,
      };
    }
    const profile = await this.deps.directory.profile(party.accountId);
    return {
      displayName: profile?.displayName ?? anonymousName(viewer.locale),
      finderBadge: profile?.finderBadge ?? false,
      pictureVersion: profile?.pictureVersion ?? null,
    };
  }

  // Sends a message. The input, the photo and the contact rules come first
  // (nothing is written for a refusal); the conversation's counter is then
  // moved by one conditional write on its open status (the one that decides a
  // race with a block), and the message is stored. A money request is
  // delivered, flagged, and reported at once.
  async send(
    viewer: Viewer,
    conversation: ConversationDocument,
    input: MessageInput,
  ) {
    const issues = messageIssues(input);
    if (issues.length === 0 && input.photoKey) {
      if (!(await this.messageStore.photoIsFree(viewer, input.photoKey))) {
        issues.push({ path: "photoKey", code: "validation.errors.invalid" });
      }
    }
    if (issues.length > 0) throw invalidInput(issues);
    if (conversation.status === "BLOCKED") throw conversationBlocked();
    const side = await this.sideOf(viewer, conversation);
    if (side === null) throw notParticipant();
    const text = input.text?.trim() ?? "";
    const lowTrust = await this.deps.trust.isLow(viewer.id);
    if (refusesContact(text, conversation.messageCount, lowTrust)) {
      throw blockedContent();
    }
    await this.messageStore.reserve(conversation);
    const flagged = asksForMoney(text);
    const message = await this.messageStore.store(viewer, conversation, {
      text,
      photoKey: input.photoKey ?? null,
      flagged,
      asOrgId: side === "FINDER" ? conversation.orgId : null,
    });
    if (flagged) await this.reports.automatic(message);
    this.tell(
      side === "CLAIMANT" ? conversation.finderId : conversation.claimantId,
      conversation.listingId,
    );
    return message;
  }

  // A message by its id, for the generic `report`: undefined when none.
  messageById(id: string) {
    return isObjectIdString(id)
      ? this.mongo.db.messages.findById(id)
      : undefined;
  }

  // The other side reports a message of the conversation: one report per
  // reporter and message, a second is the first. A message that is the
  // viewer's own, or of another conversation, is not reportable.
  async report(
    viewer: Viewer,
    conversation: ConversationDocument,
    messageId: string,
  ) {
    const message = isObjectIdString(messageId)
      ? await this.mongo.db.messages.findById(messageId)
      : undefined;
    if (
      message === undefined ||
      !message.conversationId.equals(conversation._id) ||
      (await this.isOwn(viewer, conversation, message))
    ) {
      throw invalidInput([
        { path: "messageId", code: "validation.errors.invalid" },
      ]);
    }
    await this.reports.byUser(message, viewer.id);
    return message;
  }

  // A message the viewer's side wrote: their own, or an organisation's.
  private async isOwn(
    viewer: Viewer,
    conversation: ConversationDocument,
    message: MessageDocument,
  ) {
    if (message.senderId === viewer.id) return true;
    return (
      message.asOrgId !== null &&
      (await this.sideOf(viewer, conversation)) === "FINDER"
    );
  }

  // Either side blocks the conversation: one conditional write on its open
  // status, so the one that wins a race with a send decides it. Blocking a
  // blocked conversation answers it as it is.
  async block(viewer: Viewer, conversation: ConversationDocument) {
    if ((await this.sideOf(viewer, conversation)) === null) {
      throw notParticipant();
    }
    await this.mongo
      .as(viewer.id)
      .db.conversations.updateMany(
        { _id: conversation._id, status: "OPEN" },
        { status: "BLOCKED", blockedBy: viewer.id },
      );
    const blocked = await this.find(conversation._id.toHexString());
    if (blocked === undefined) throw notParticipant();
    return blocked;
  }

  // Tells the other side of a new message, in the background: a notice names
  // the kind and the listing, nothing of the message.
  private tell(accountId: string, listingId: ObjectId) {
    this.deps.background.run("message notice", () =>
      this.deps.notifier.notify(accountId, {
        kind: "MESSAGE",
        listingId: listingId.toHexString(),
      }),
    );
  }
}
