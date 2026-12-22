import { type MediaBucket, mediaObjectKey } from "@softistx/alxia-media";
import { isObjectIdString, type ReadDocumentOf } from "@softistx/mongo";
import type { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import type { AppMongo } from "@/config/db";
import type {
  ConversationsService,
  TrustScores,
} from "@/modules/conversations";
import type { ListingDocument, ListingsService } from "@/modules/listings";
import type { TrustEvents } from "@/modules/moderation";
import type { NotifyService } from "@/modules/notifications";
import type { Now } from "@/shared/dates";
import { isDuplicate } from "@/shared/duplicate-key";
import { invalidInput } from "@/shared/errors";
import { last4Key } from "@/shared/last4";
import type { IdVault } from "@/vault";
import { claimedListingLoader } from "../claims.data-loader";
import {
  alreadyClaimed,
  claimLocked,
  claimNotFound,
  claimNotOpen,
  claimNotPending,
  proofFailed,
} from "../claims.errors";
import { SELFIE_FULL, SELFIE_KIND } from "../claims.media";
import {
  type ClaimInput,
  claimIssues,
  MAX_FAILED_PROOFS,
  requirementsOf,
} from "../claims.rules";
import { answersOf } from "../claims.utils";
import type { claims } from "../models";
import { ClaimLimits } from "./claims.limits";

export type ClaimDocument = ReadDocumentOf<typeof claims>;

export interface ClaimsDeps {
  listings: Pick<ListingsService, "markClaimed" | "find" | "publicByIds">;
  // The chat opened for an accepted claim (spec §5.10).
  conversations: Pick<ConversationsService, "open" | "openedClaims">;
  notifier: Pick<NotifyService, "notify">;
  // A failed proof weighs on the claimant's trust score (moderation's).
  trust: TrustEvents & Pick<TrustScores, "isLow">;
  vault: IdVault;
  bucket: Pick<MediaBucket, "delete">;
  background: { run(name: string, task: () => Promise<unknown>): void };
  now: Now;
}

// The claims (spec §5.9): a claimant answers the finder's questions and, on an
// ID document, gives the number's last four characters (compared as a keyed
// hash, never stored) and a selfie (a private key). Three open claims, five a
// day, three failed proofs on one listing lock the account out of it. The
// finder, or an agent of the listing's organisation, accepts or rejects: an
// accepted claim moves the listing to `CLAIMED`. Who may decide is the guard's,
// asked before any call here that decides.
export class ClaimsService {
  private readonly limits: ClaimLimits;
  private readonly claimed: ReturnType<typeof claimedListingLoader>;

  constructor(
    private readonly mongo: AppMongo,
    private readonly deps: ClaimsDeps,
  ) {
    this.limits = new ClaimLimits(mongo, deps.now, deps.trust);
    this.claimed = claimedListingLoader(deps.listings);
  }

  find(id: string) {
    return isObjectIdString(id) ? this.mongo.db.claims.findById(id) : undefined;
  }

  // The listing a claim is on, batched over a page of claims; null once a
  // visitor may no longer read it.
  listingOf(claim: ClaimDocument) {
    return this.claimed.load(claim.listingId);
  }

  // The claimant's own claims, newest first.
  mine(viewer: Viewer) {
    return this.mongo.db.claims.findMany({
      filter: { claimantId: viewer.id },
      limit: 50,
      sort: { createdAt: -1 },
    });
  }

  // A listing's claims, as its editors read them (the guard's call).
  ofListing(listingId: string) {
    return this.mongo.db.claims.findMany({
      filter: { listingId },
      limit: 100,
      sort: { createdAt: -1 },
    });
  }

  // The claims on these listings that still wait for their finder's decision.
  private waitingOn(listingIds: readonly ObjectId[]) {
    return {
      listingId: { $in: [...listingIds] },
      status: "PENDING" as const,
    };
  }

  countWaiting(listingIds: readonly ObjectId[]) {
    return this.mongo.db.claims.count(this.waitingOn(listingIds));
  }

  // Those of `listingIds` that have such a claim.
  async waitingListingIds(listingIds: readonly ObjectId[]) {
    const found = await this.mongo.db.claims.findMany({
      filter: this.waitingOn(listingIds),
      projection: { listingId: 1 },
    });
    return found.map((claim) => claim.listingId);
  }

  // What a claim on the listing asks, for a claimant who may make one.
  requirements(listing: ListingDocument) {
    this.assertClaimable(listing);
    return requirementsOf(listing);
  }

  // Makes a claim. The cheap refusals come first, then the input, then the
  // proof: the attempt is reserved by an atomic increment before the digits
  // are compared, a wrong ending is stored as `PROOF_FAILED` (it counts toward
  // the lock) and refused. The limits are checked again after the insert, the
  // claim past them taken back. `listing` is public and not the viewer's (the
  // guard's checks).
  async create(viewer: Viewer, listing: ListingDocument, input: ClaimInput) {
    this.assertClaimable(listing);
    await this.limits.precheck(viewer, listing);
    const required = requirementsOf(listing);
    const issues = claimIssues(input, required);
    if (issues.length === 0 && required.needsSelfie) {
      if (!(await this.selfieIsFree(viewer, input.selfieKey as string))) {
        issues.push({
          path: "input.selfieKey",
          code: "validation.errors.invalid",
        });
      }
    }
    if (issues.length > 0) throw invalidInput(issues);
    const tried = required.needsLast4
      ? await this.limits.reserveProof(viewer, listing)
      : 0;
    if (tried > MAX_FAILED_PROOFS) throw claimLocked();
    const matched = required.needsLast4
      ? this.digitsMatch(listing, input.idNumberLast4 as string)
      : null;
    if (matched === true) await this.limits.giveBackProof(viewer, listing);
    const created = await this.insert(viewer, listing, input, matched);
    if (matched === false) {
      await this.dropSelfie(input.selfieKey);
      await this.deps.trust.record(viewer.id, { kind: "failed-proof" });
      const left = MAX_FAILED_PROOFS - tried;
      throw left > 0 ? proofFailed(left) : claimLocked();
    }
    const refusal = await this.limits.afterInsert(viewer, created);
    if (refusal !== undefined) {
      await this.dropSelfie(created.selfieKey);
      throw refusal;
    }
    this.tell(listing.authorId, listing._id.toHexString());
    return created;
  }

  // The claimant takes a waiting claim back.
  async withdraw(viewer: Viewer, id: string) {
    const claim = await this.find(id);
    if (claim === undefined || claim.claimantId !== viewer.id) {
      throw claimNotFound();
    }
    return this.conclude(viewer, claim, "WITHDRAWN");
  }

  // The finder accepts or rejects a waiting claim. The claim moves first, in
  // one conditional write on its waiting status (the one of two callers racing
  // that wins is the decision, the other is refused); accepting then moves the
  // listing to `CLAIMED` (refused when it is not open, the claim put back to
  // waiting) and tells the claimant.
  async decide(
    viewer: Viewer,
    claim: ClaimDocument,
    decision: "ACCEPTED" | "REJECTED",
  ) {
    const listingId = claim.listingId.toHexString();
    const decided = await this.conclude(viewer, claim, decision);
    if (decision === "ACCEPTED") {
      try {
        await this.deps.listings.markClaimed(viewer, listingId);
      } catch (error) {
        await this.reopen(claim);
        throw error;
      }
      await this.openChat(viewer, decided);
    }
    this.tell(claim.claimantId, listingId);
    return decided;
  }

  // The conversation of an accepted claim. A failure is logged: the claim is
  // accepted, and `healChats` opens the chat at the next time either side
  // lists its conversations or opens one.
  private async openChat(viewer: Viewer, claim: ClaimDocument) {
    try {
      await this.deps.conversations.open(
        viewer.id,
        claim,
        await this.orgOf(claim.listingId),
      );
    } catch (error) {
      console.error(
        `rouvix-api: chat of claim ${claim._id} not opened:`,
        error,
      );
    }
  }

  // The organisation whose register the claim's listing is in, if any.
  private async orgOf(listingId: ObjectId) {
    const listing = await this.deps.listings.find(listingId.toHexString());
    return listing?.orgId ?? null;
  }

  // Opens the chat of every accepted claim of the viewer (as claimant, or as
  // the account that accepted it) that has none: a failed opening after an
  // accept heals here, and `open` is idempotent through its `claimId` index.
  // A failure is logged, never thrown at the reader.
  async healChats(viewer: Viewer) {
    const accepted = await this.mongo.db.claims.findMany({
      filter: {
        $or: [
          { claimantId: viewer.id, status: "ACCEPTED" },
          { decidedBy: viewer.id, status: "ACCEPTED" },
        ],
      },
      limit: 50,
      sort: { createdAt: -1 },
    });
    if (accepted.length === 0) return;
    const opened = await this.deps.conversations.openedClaims(
      accepted.map((claim) => claim._id),
    );
    for (const claim of accepted) {
      if (opened.has(claim._id.toHexString())) continue;
      const finderId =
        claim.claimantId === viewer.id ? claim.decidedBy : viewer.id;
      if (finderId === null || finderId === claim.claimantId) continue;
      try {
        await this.deps.conversations.open(
          finderId,
          claim,
          await this.orgOf(claim.listingId),
        );
      } catch (error) {
        console.error(
          `rouvix-api: chat of claim ${claim._id} not healed:`,
          error,
        );
      }
    }
  }

  // A listing that closes or is taken down: every selfie goes, and the claims
  // still waiting expire. It never fails the call that closed the listing: a
  // claim that cannot be settled is logged.
  async settle(listingId: string) {
    const { claims } = this.mongo.db;
    const all = await this.ofListing(listingId).catch((error: unknown) => {
      console.error(`rouvix-api: claims of ${listingId} not settled:`, error);
      return [];
    });
    for (const claim of all) {
      try {
        const id = claim._id;
        await this.dropSelfie(claim.selfieKey);
        await claims.updateMany({ _id: id }, { selfieKey: null });
        await claims.updateMany(
          { _id: id, status: "PENDING" },
          { status: "EXPIRED" },
        );
      } catch (error) {
        console.error(`rouvix-api: claim ${claim._id} not settled:`, error);
      }
    }
  }

  // The one conditional write of a decision: the claim must still be waiting
  // when it is written, whatever was read before. Its selfie goes unless the
  // claim is accepted (the finder reads it meanwhile).
  private async conclude(
    viewer: Viewer,
    claim: ClaimDocument,
    status: "WITHDRAWN" | "REJECTED" | "ACCEPTED",
  ) {
    const id = claim._id.toHexString();
    const changed = await this.mongo.as(viewer.id).db.claims.updateMany(
      { _id: claim._id, status: "PENDING" },
      {
        status,
        decidedAt: this.deps.now(),
        decidedBy: viewer.id,
        ...(status !== "ACCEPTED" && { selfieKey: null }),
      },
    );
    if (changed === 0) {
      const fresh = await this.find(id);
      throw fresh === undefined
        ? claimNotFound()
        : claimNotPending(fresh.status);
    }
    if (status !== "ACCEPTED") await this.dropSelfie(claim.selfieKey);
    const decided = await this.find(id);
    if (decided === undefined) throw claimNotFound();
    return decided;
  }

  // An accepted claim whose listing could not be claimed waits again while
  // the listing is still open (or already claimed). A listing that closed
  // meanwhile was settled before this claim stopped being ACCEPTED, so the
  // claim expires here and its selfie goes, as `settle` would have done.
  private async reopen(claim: ClaimDocument) {
    const listing = await this.deps.listings.find(
      claim.listingId.toHexString(),
    );
    const filter = { _id: claim._id, status: "ACCEPTED" as const };
    if (listing?.status === "OPEN" || listing?.status === "CLAIMED") {
      await this.mongo.db.claims.updateMany(filter, {
        status: "PENDING",
        decidedAt: null,
      });
      return;
    }
    const changed = await this.mongo.db.claims.updateMany(filter, {
      status: "EXPIRED",
      selfieKey: null,
    });
    if (changed > 0) await this.dropSelfie(claim.selfieKey);
  }

  // The claim written, a second live claim of the account on the listing (the
  // unique index) refused as already claimed.
  private async insert(
    viewer: Viewer,
    listing: ListingDocument,
    input: ClaimInput,
    matched: boolean | null,
  ) {
    try {
      return await this.mongo.as(viewer.id).db.claims.create({
        listingId: listing._id,
        claimantId: viewer.id,
        status: matched === false ? "PROOF_FAILED" : "PENDING",
        answers: answersOf(requirementsOf(listing).prompts, input.answers),
        digitsMatched: matched,
        selfieKey: matched === false ? null : (input.selfieKey ?? null),
      });
    } catch (error) {
      throw isDuplicate(error) ? alreadyClaimed() : error;
    }
  }

  private assertClaimable(listing: ListingDocument) {
    if (listing.status !== "OPEN" || listing.kind !== "FOUND") {
      throw claimNotOpen();
    }
  }

  // Whether the digits are the document's: the keyed hash of the ending is the
  // one the listing keeps. Nothing of the ending is stored.
  private digitsMatch(listing: ListingDocument, given: string) {
    const key = last4Key(given);
    return (
      key !== null &&
      listing.idLast4Hash !== null &&
      this.deps.vault.fieldHash("last4", listing.countryCode, key) ===
        listing.idLast4Hash
    );
  }

  // A selfie key is the claimant's own selfie upload (not a listing photo's
  // key, not one whose claim was refused: its row goes with it), not on
  // another claim.
  private async selfieIsFree(viewer: Viewer, key: string) {
    const upload = await this.mongo.db.listingUploads.findById(key);
    if (
      upload === undefined ||
      upload.accountId !== viewer.id ||
      upload.kind !== SELFIE_KIND
    ) {
      return false;
    }
    return (
      (await this.mongo.db.claims.findFirst({ selfieKey: key })) === undefined
    );
  }

  // A selfie goes: its object and its upload row, so the key cannot be used
  // again. Never throws: what failed is logged.
  // Answers whether the object is gone (nothing to drop counts as gone).
  async dropSelfie(key: string | null | undefined): Promise<boolean> {
    if (!key) return true;
    try {
      await this.deps.bucket.delete({
        key: mediaObjectKey(SELFIE_KIND, key, SELFIE_FULL),
      });
      await this.mongo.db.listingUploads.deleteMany({ _id: key });
      return true;
    } catch (error) {
      console.error(`rouvix-api: selfie ${key} not removed:`, error);
      return false;
    }
  }

  // Tells an account of a claim, in the background: a notice names the kind
  // and the listing, nothing of the claim.
  private tell(accountId: string, listingId: string) {
    this.deps.background.run("claim notice", () =>
      this.deps.notifier.notify(accountId, { kind: "CLAIM", listingId }),
    );
  }
}
