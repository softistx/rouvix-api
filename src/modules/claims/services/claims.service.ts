import { type MediaBucket, mediaObjectKey } from "@softistx/alxia-media";
import { isObjectIdString, type ReadDocumentOf } from "@softistx/mongo";
import type { Viewer } from "@/auth/access";
import type { AppMongo } from "@/config/db";
import { last4Key } from "@/modules/alerts";
import type { ListingDocument, ListingsService } from "@/modules/listings";
import type { NotifyService } from "@/modules/notifications";
import type { Now } from "@/shared/dates";
import { invalidInput } from "@/shared/errors";
import type { IdVault } from "@/vault";
import {
  alreadyClaimed,
  claimLimit,
  claimLocked,
  claimNotFound,
  claimNotOpen,
  claimNotPending,
  dailyLimit,
  proofFailed,
} from "../claims.errors";
import { SELFIE_FULL, SELFIE_KIND } from "../claims.media";
import {
  type ClaimInput,
  claimIssues,
  MAX_CLAIMS_PER_DAY,
  MAX_FAILED_PROOFS,
  MAX_OPEN_CLAIMS,
  requirementsOf,
} from "../claims.rules";
import { answersOf, dayWindowStart, secondsUntilFree } from "../claims.utils";
import type { claims } from "../models";

export type ClaimDocument = ReadDocumentOf<typeof claims>;

export interface ClaimsDeps {
  listings: Pick<ListingsService, "markClaimed">;
  notifier: Pick<NotifyService, "notify">;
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
  constructor(
    private readonly mongo: AppMongo,
    private readonly deps: ClaimsDeps,
  ) {}

  find(id: string) {
    return isObjectIdString(id) ? this.mongo.db.claims.findById(id) : undefined;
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

  // What a claim on the listing asks, for a claimant who may make one.
  requirements(listing: ListingDocument) {
    this.assertClaimable(listing);
    return requirementsOf(listing);
  }

  // Makes a claim. The limits come first, then the input, then the proof: a
  // wrong ending is stored as `PROOF_FAILED` (it counts toward the lock) and
  // refused. `listing` is public and not the viewer's (the guard's checks).
  async create(viewer: Viewer, listing: ListingDocument, input: ClaimInput) {
    this.assertClaimable(listing);
    const failed = await this.checkLimits(viewer, listing);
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
    const matched = required.needsLast4
      ? this.digitsMatch(listing, input.idNumberLast4 as string)
      : null;
    const created = await this.mongo.as(viewer.id).db.claims.create({
      listingId: listing._id,
      claimantId: viewer.id,
      status: matched === false ? "PROOF_FAILED" : "PENDING",
      answers: answersOf(required.prompts, input.answers),
      digitsMatched: matched,
      selfieKey: matched === false ? null : (input.selfieKey ?? null),
    });
    if (matched === false) {
      await this.dropSelfie(input.selfieKey);
      const left = MAX_FAILED_PROOFS - failed - 1;
      throw left > 0 ? proofFailed(left) : claimLocked();
    }
    await this.settleRace(viewer, created);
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

  // The finder accepts or rejects a waiting claim. Accepting moves the
  // listing to `CLAIMED` (refused when it is not open) and tells the claimant.
  async decide(
    viewer: Viewer,
    given: ClaimDocument,
    decision: "ACCEPTED" | "REJECTED",
  ) {
    let claim = given;
    claim = await this.pending(claim);
    const listingId = claim.listingId.toHexString();
    if (decision === "ACCEPTED") {
      await this.deps.listings.markClaimed(viewer, listingId);
    }
    const decided = await this.conclude(viewer, claim, decision);
    this.tell(claim.claimantId, listingId);
    return decided;
  }

  // A listing that closes or is taken down: every selfie goes, and the claims
  // still waiting expire.
  async settle(listingId: string) {
    const all = await this.ofListing(listingId);
    for (const claim of all) {
      await this.dropSelfie(claim.selfieKey);
      await this.mongo.db.claims.update(claim._id.toHexString(), {
        selfieKey: null,
        ...(claim.status === "PENDING" && { status: "EXPIRED" as const }),
      });
    }
  }

  private async conclude(
    viewer: Viewer,
    claim: ClaimDocument,
    status: "WITHDRAWN" | "REJECTED" | "ACCEPTED",
  ) {
    await this.pending(claim);
    // A selfie is kept for the finder while the claim may still be accepted.
    if (status !== "ACCEPTED") await this.dropSelfie(claim.selfieKey);
    return this.mongo.as(viewer.id).db.claims.update(claim._id.toHexString(), {
      status,
      decidedAt: this.deps.now(),
      ...(status !== "ACCEPTED" && { selfieKey: null }),
    });
  }

  // The claim as stored now, which must still be waiting: a decision made
  // since the caller read it is not decided again.
  private async pending(claim: ClaimDocument) {
    const fresh = await this.find(claim._id.toHexString());
    if (fresh === undefined) throw claimNotFound();
    if (fresh.status !== "PENDING") throw claimNotPending(fresh.status);
    return fresh;
  }

  private assertClaimable(listing: ListingDocument) {
    if (listing.status !== "OPEN" || listing.kind !== "FOUND") {
      throw claimNotOpen();
    }
  }

  // The lock, the claims already waiting or accepted, the open and daily
  // limits; answers the failed proofs the account has on this listing.
  private async checkLimits(viewer: Viewer, listing: ListingDocument) {
    const { claims } = this.mongo.db;
    const now = this.deps.now();
    const failed = await claims.count({
      claimantId: viewer.id,
      listingId: listing._id,
      status: "PROOF_FAILED",
    });
    if (failed >= MAX_FAILED_PROOFS) throw claimLocked();
    const same = await claims.count({
      claimantId: viewer.id,
      listingId: listing._id,
      status: { $in: ["PENDING", "ACCEPTED"] },
    });
    if (same > 0) throw alreadyClaimed();
    const open = await claims.count({
      claimantId: viewer.id,
      status: "PENDING",
    });
    if (open >= MAX_OPEN_CLAIMS) throw claimLimit(MAX_OPEN_CLAIMS);
    const recent = await claims.findMany({
      filter: {
        claimantId: viewer.id,
        createdAt: { $gte: dayWindowStart(now) },
      },
      limit: MAX_CLAIMS_PER_DAY,
      sort: { createdAt: 1 },
    });
    const oldest = recent[0];
    if (recent.length >= MAX_CLAIMS_PER_DAY && oldest !== undefined) {
      throw dailyLimit(
        MAX_CLAIMS_PER_DAY,
        secondsUntilFree(oldest.createdAt, now),
      );
    }
    return failed;
  }

  // Counted after the write: two claims racing past the checks leave one too
  // many, and the later one is taken back.
  private async settleRace(viewer: Viewer, created: ClaimDocument) {
    const open = await this.mongo.db.claims.count({
      claimantId: viewer.id,
      status: "PENDING",
    });
    if (open <= MAX_OPEN_CLAIMS) return;
    await this.mongo.db.claims.delete(created._id.toHexString());
    await this.dropSelfie(created.selfieKey);
    throw claimLimit(MAX_OPEN_CLAIMS);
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

  // A selfie key is the claimant's own upload, not on another claim.
  private async selfieIsFree(viewer: Viewer, key: string) {
    const upload = await this.mongo.db.listingUploads.findById(key);
    if (upload === undefined || upload.accountId !== viewer.id) return false;
    return (
      (await this.mongo.db.claims.findFirst({ selfieKey: key })) === undefined
    );
  }

  private async dropSelfie(key: string | null | undefined) {
    if (!key) return;
    try {
      await this.deps.bucket.delete({
        key: mediaObjectKey(SELFIE_KIND, key, SELFIE_FULL),
      });
    } catch (error) {
      console.error(`rouvix-api: selfie ${key} not removed:`, error);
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
