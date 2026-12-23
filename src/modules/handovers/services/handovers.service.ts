import { isObjectIdString, type ReadDocumentOf } from "@softistx/mongo";
import { ObjectId } from "mongodb";
import type { Access, Viewer } from "@/auth/access";
import type { AppMongo } from "@/config/db";
import type { SafePlacesService } from "@/modules/config";
import type { ConversationDocument } from "@/modules/conversations";
import { conversationBlocked, sideOf } from "@/modules/conversations";
import type { ListingDocument } from "@/modules/listings";
import type { TrustEvents } from "@/modules/moderation";
import type { NotifyService } from "@/modules/notifications";
import type { Now } from "@/shared/dates";
import { isDuplicate } from "@/shared/duplicate-key";
import { invalidInput } from "@/shared/errors";
import { fromGeoJson } from "@/shared/geo";
import { sameHash } from "@/shared/same-hash";
import type { IdVault } from "@/vault";
import {
  agreedHandoverLoader,
  safePlacePointLoader,
} from "../handovers.data-loader";
import {
  alreadyAgreed,
  codeAttempts,
  codeExpired,
  codeInvalid,
  codeNotIssued,
  notAgreed,
  notClaimant,
  notFinder,
  notProposed,
  proposalChanged,
} from "../handovers.errors";
import {
  codeExpiry,
  isCodeExpired,
  isCodeShaped,
  isSameProposal,
  MAX_CODE_ATTEMPTS,
  proposalIssues,
} from "../handovers.rules";
import { newCode } from "../handovers.utils";
import type { handovers } from "../models";
import { HandoverLimits } from "./handover-limits.service";

export type HandoverDocument = ReadDocumentOf<typeof handovers>;

// What the two sides of a conversation and of its handover share.
export type HandoverSides = {
  finderId: string;
  claimantId: string;
  orgId: ObjectId | null;
};

// Radius and count of the places suggested around a found item.
const PLACES_RADIUS_M = 10_000;
const PLACES_COUNT = 5;

export interface HandoversDeps {
  safePlaces: Pick<SafePlacesService, "near" | "find">;
  access: Pick<Access, "isOrgAgent">;
  listings: {
    find(id: string): Promise<ListingDocument | undefined>;
    close(viewer: Viewer, id: string, reason: "RECOVERED"): Promise<unknown>;
  };
  matches: { settleFound(foundId: ObjectId): Promise<void> };
  // The register of the organisation the item is kept at (a port: the
  // register module depends on this one): told when a handover of one of its
  // entries is confirmed, so the entry is marked however it was confirmed.
  register: {
    handedOver(viewer: Viewer, handover: HandoverDocument): Promise<void>;
  };
  notifier: Pick<NotifyService, "notify">;
  // A confirmed handover raises both sides' trust score (moderation's).
  trust: TrustEvents;
  background: { run(name: string, task: () => Promise<unknown>): void };
  vault: Pick<IdVault, "fieldHash">;
  now: Now;
}

// The handover of one conversation (spec §5.11). The finder proposes a police
// place and a time (the claimant may counter, and the finder accept that
// without ever seeing a code), the claimant accepts and receives a six-digit code (shown
// once, only its keyed hash is stored), and the finder confirms with it: five
// tries, each reserved before it is compared. A good code closes the listing
// and settles what hangs on it; every state change is one conditional write on
// the status it leaves, so a second confirm is refused. Who may call is
// checked here against the two sides, after the resolver's participant guard.
export class HandoversService {
  private readonly limits: HandoverLimits;
  private readonly placePoints: ReturnType<typeof safePlacePointLoader>;
  private readonly agreed: ReturnType<typeof agreedHandoverLoader>;

  constructor(
    private readonly mongo: AppMongo,
    private readonly deps: HandoversDeps,
  ) {
    this.limits = new HandoverLimits(mongo, deps.now);
    this.placePoints = safePlacePointLoader(mongo);
    this.agreed = agreedHandoverLoader(mongo);
  }

  // The agreed handover of an organisation's listing, batched for a page.
  agreedOfListing(orgId: ObjectId, listingId: ObjectId) {
    return this.agreed.load(
      `${orgId.toHexString()}:${listingId.toHexString()}`,
    );
  }

  // The handover of a listing that is agreed or confirmed: the one the
  // register must not let an entry be transferred or destroyed under.
  openOfListing(listingId: ObjectId) {
    return this.mongo.db.handovers.findFirst({
      listingId,
      status: { $in: ["AGREED", "CONFIRMED"] },
    });
  }

  ofConversation(conversation: ConversationDocument) {
    return this.mongo.db.handovers.findFirst({
      conversationId: conversation._id,
    });
  }

  find(id: string) {
    return isObjectIdString(id)
      ? this.mongo.db.handovers.findById(id)
      : undefined;
  }

  // Where the handover is: the point copied at proposal time, or, for an older
  // document, the safe place's current one.
  async placeLocation(handover: HandoverDocument) {
    const point =
      handover.placeLocation ??
      (await this.placePoints.load(handover.safePlaceId.toHexString()));
    return point === null ? null : fromGeoJson(point);
  }

  // The places around the listing, nearest first: the police stations and the
  // verified partner organisations that flagged themselves as safe places
  // (spec §5.12; a partner's place exists only while it is verified).
  async suggestSafePlaces(listing: ListingDocument) {
    const point = fromGeoJson(listing.geo ?? listing.place.point);
    return this.deps.safePlaces.near(point, {
      radiusM: PLACES_RADIUS_M,
      first: PLACES_COUNT,
      countryCode: listing.countryCode,
    });
  }

  // Whether the viewer is on the finder side of the handover: the account that
  // accepted the claim, or any agent of the organisation the item is in.
  async isFinderSide(viewer: Viewer, sides: HandoverSides) {
    return (await sideOf(this.deps.access, viewer, sides)) === "FINDER";
  }

  // The finder proposes a place and a time; a proposal still waiting is
  // replaced by the new one. Once the claimant accepted, nothing changes.
  async propose(
    viewer: Viewer,
    conversation: ConversationDocument,
    input: { safePlaceId: string; at: Date },
  ) {
    if (!(await this.isFinderSide(viewer, conversation))) throw notFinder();
    if (conversation.status === "BLOCKED") throw conversationBlocked();
    const fields = await this.proposalFields(input);
    const made = await this.upsert(viewer, conversation, {
      ...fields,
      proposedBy: "FINDER",
    });
    this.tell(conversation.claimantId, conversation.listingId);
    return made;
  }

  // The claimant answers a waiting proposal (or revises their own counter)
  // with another place and time: one conditional write while PROPOSED.
  async counter(
    viewer: Viewer,
    conversation: ConversationDocument,
    handover: HandoverDocument,
    input: { safePlaceId: string; at: Date },
  ) {
    if (handover.claimantId !== viewer.id) throw notClaimant();
    if (conversation.status === "BLOCKED") throw conversationBlocked();
    const fields = await this.proposalFields(input);
    const changed = await this.mongo
      .as(viewer.id)
      .db.handovers.updateMany(
        { _id: handover._id, status: "PROPOSED" },
        { ...fields, proposedBy: "CLAIMANT" },
      );
    if (changed === 0) throw notProposed();
    const current = await this.mongo.db.handovers.findById(handover._id);
    if (current === undefined) throw notProposed();
    this.tell(handover.finderId, handover.listingId);
    return current;
  }

  // The finder side accepts the claimant's counter, as they saw it: agreed with
  // no code. The code is the claimant's alone, who gets it with `reissueCode`.
  async acceptCounter(
    viewer: Viewer,
    handover: HandoverDocument,
    seen: { safePlaceId: string; at: Date },
  ) {
    if (!(await this.isFinderSide(viewer, handover))) throw notFinder();
    const agreed = await this.agree(viewer, handover, seen, "CLAIMANT", {
      codeHash: null,
      codeExpiresAt: null,
      agreedAt: this.deps.now(),
    });
    this.tell(handover.claimantId, handover.listingId);
    return agreed;
  }

  // The claimant accepts the finder's proposal: the write PROPOSED to AGREED
  // stores the hash of a new code, which is returned once. A client that does
  // not say what it saw accepts what the server just read.
  async accept(
    viewer: Viewer,
    handover: HandoverDocument,
    seen?: {
      safePlaceId?: string | null | undefined;
      at?: Date | null | undefined;
    },
  ) {
    if (handover.claimantId !== viewer.id) throw notClaimant();
    const code = newCode();
    const now = this.deps.now();
    const at = seen?.at ?? handover.at;
    const safePlaceId = seen?.safePlaceId ?? handover.safePlaceId.toHexString();
    const agreed = await this.agree(
      viewer,
      handover,
      { at, safePlaceId },
      { $ne: "CLAIMANT" },
      {
        codeHash: this.hashOf(handover, code),
        codeExpiresAt: codeExpiry(at, now),
        agreedAt: now,
      },
    );
    this.tell(handover.finderId, handover.listingId);
    return { handover: agreed, code };
  }

  // The claimant lost the code, or has none yet (an accepted counter): while
  // the handover is AGREED, one conditional write replaces its hash, which
  // revokes the old code, and the tries counter starts again. The new code is
  // returned once.
  async reissueCode(viewer: Viewer, handover: HandoverDocument) {
    if (handover.claimantId !== viewer.id) throw notClaimant();
    const code = newCode();
    const changed = await this.mongo.as(viewer.id).db.handovers.updateMany(
      { _id: handover._id, status: "AGREED" },
      {
        codeHash: this.hashOf(handover, code),
        codeExpiresAt: codeExpiry(handover.at, this.deps.now()),
      },
    );
    if (changed === 0) throw notAgreed();
    await this.limits.reset(handover._id);
    const current = await this.mongo.db.handovers.findById(handover._id);
    if (current === undefined) throw notAgreed();
    return { handover: current, code };
  }

  // The finder confirms with the code the claimant reads out. The attempt is
  // reserved before the comparison: past the fifth, nothing is compared. A
  // good code is the one conditional write AGREED to CONFIRMED, then the
  // listing and what hangs on it settle (a failure there is logged).
  async confirm(viewer: Viewer, handover: HandoverDocument, code: string) {
    if (!(await this.isFinderSide(viewer, handover))) throw notFinder();
    if (handover.status !== "AGREED") throw notAgreed();
    if (handover.codeHash === null) throw codeNotIssued();
    if (isCodeExpired(handover.codeExpiresAt, this.deps.now())) {
      throw codeExpired();
    }
    const tried = await this.limits.reserve(handover._id);
    if (tried > MAX_CODE_ATTEMPTS) throw codeAttempts();
    const good =
      isCodeShaped(code) &&
      sameHash(handover.codeHash, this.hashOf(handover, code));
    if (!good) throw codeInvalid(MAX_CODE_ATTEMPTS - tried);
    const now = this.deps.now();
    const changed = await this.mongo.as(viewer.id).db.handovers.updateMany(
      {
        _id: handover._id,
        status: "AGREED",
        codeHash: handover.codeHash,
        // `null` matches a missing field too: a code with no expiry.
        $or: [{ codeExpiresAt: null }, { codeExpiresAt: { $gte: now } }],
      },
      { status: "CONFIRMED", confirmedAt: now },
    );
    if (changed === 0) throw notAgreed();
    await this.settle(viewer, handover);
    await Promise.all([
      this.deps.trust.record(handover.claimantId, { kind: "handover" }),
      this.deps.trust.record(handover.finderId, { kind: "handover" }),
    ]);
    const confirmed = await this.mongo.db.handovers.findById(handover._id);
    if (confirmed === undefined) throw notAgreed();
    return confirmed;
  }

  // The listing is recovered: closed (its claims expire and its ID photos go
  // with it), its match claimed, the claimant told. Each step's failure is
  // logged and never fails the confirmed handover.
  async settle(
    viewer: Viewer,
    handover: HandoverDocument,
    options: { tell: boolean } = { tell: true },
  ) {
    const id = handover.listingId.toHexString();
    const steps: [string, () => Promise<unknown>][] = [
      ["close", () => this.deps.listings.close(viewer, id, "RECOVERED")],
      ["match", () => this.deps.matches.settleFound(handover.listingId)],
      ...(handover.orgId === null
        ? []
        : [
            [
              "register",
              () => this.deps.register.handedOver(viewer, handover),
            ] as [string, () => Promise<unknown>],
          ]),
    ];
    for (const [name, run] of steps) {
      try {
        await run();
      } catch (error) {
        console.error(`rouvix-api: handover ${name} of ${id} failed:`, error);
      }
    }
    if (options.tell) this.tell(handover.claimantId, handover.listingId);
  }

  // What a proposed place and time store, refused on the same issues whoever
  // proposes: the place's name, town and point are copied.
  private async proposalFields(input: { safePlaceId: string; at: Date }) {
    const issues = proposalIssues(input.at, this.deps.now());
    const place = isObjectIdString(input.safePlaceId)
      ? await this.deps.safePlaces.find(new ObjectId(input.safePlaceId))
      : undefined;
    if (place === undefined) {
      issues.push({ path: "safePlaceId", code: "validation.errors.invalid" });
    }
    if (issues.length > 0 || place === undefined) throw invalidInput(issues);
    return {
      safePlaceId: place._id,
      placeName: place.name,
      placeCity: place.city,
      placeLocation: place.location,
      at: input.at,
    };
  }

  // Both acceptances: one conditional write PROPOSED to AGREED, on the side
  // that proposed and on the time and place the accepting one saw.
  private async agree(
    viewer: Viewer,
    handover: HandoverDocument,
    seen: { safePlaceId: string; at: Date },
    proposedBy: "CLAIMANT" | { $ne: "CLAIMANT" },
    agreement: {
      codeHash: string | null;
      codeExpiresAt: Date | null;
      agreedAt: Date;
    },
  ) {
    const safePlaceId = isObjectIdString(seen.safePlaceId)
      ? new ObjectId(seen.safePlaceId)
      : undefined;
    const changed =
      safePlaceId === undefined
        ? 0
        : await this.mongo.as(viewer.id).db.handovers.updateMany(
            {
              _id: handover._id,
              status: "PROPOSED",
              proposedBy,
              at: seen.at,
              safePlaceId,
            },
            { status: "AGREED", ...agreement },
          );
    const current = await this.mongo.db.handovers.findById(handover._id);
    if (changed > 0 && current !== undefined) return current;
    const moved =
      current?.status === "PROPOSED" &&
      !isSameProposal(current, seen.at, safePlaceId);
    throw moved ? proposalChanged() : notProposed();
  }

  // Creates the conversation's handover, or replaces its waiting proposal;
  // an agreed or confirmed one is not changed.
  private async upsert(
    viewer: Viewer,
    conversation: ConversationDocument,
    fields: {
      safePlaceId: ObjectId;
      placeName: string;
      placeCity: string;
      placeLocation: { type: "Point"; coordinates: [number, number] };
      at: Date;
      proposedBy: "FINDER";
    },
  ) {
    const { handovers } = this.mongo.as(viewer.id).db;
    try {
      return await handovers.create({
        conversationId: conversation._id,
        listingId: conversation.listingId,
        claimId: conversation.claimId,
        finderId: conversation.finderId,
        claimantId: conversation.claimantId,
        orgId: conversation.orgId,
        status: "PROPOSED",
        ...fields,
      });
    } catch (error) {
      if (!isDuplicate(error)) throw error;
    }
    const changed = await handovers.updateMany(
      { conversationId: conversation._id, status: "PROPOSED" },
      fields,
    );
    if (changed === 0) throw alreadyAgreed();
    const current = await this.mongo.db.handovers.findFirst({
      conversationId: conversation._id,
    });
    if (current === undefined) throw alreadyAgreed();
    return current;
  }

  private hashOf(handover: HandoverDocument, code: string) {
    return this.deps.vault.fieldHash(
      "handover",
      handover._id.toHexString(),
      code,
    );
  }

  private tell(accountId: string, listingId: ObjectId) {
    this.deps.background.run("handover notice", () =>
      this.deps.notifier.notify(accountId, {
        kind: "MESSAGE",
        listingId: listingId.toHexString(),
      }),
    );
  }
}
