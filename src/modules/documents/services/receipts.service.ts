import type { ReadDocumentOf } from "@softistx/mongo";
import type { Viewer } from "@/auth/access";
import type { AppMongo } from "@/config/db";
import type { ListingDocument } from "@/modules/listings";
import type { Now } from "@/shared/dates";
import { isDuplicate } from "@/shared/duplicate-key";
import { sameHash } from "@/shared/same-hash";
import { notLost, notPublished } from "../documents.errors";
import {
  hasBeenPublished,
  isReferenceShaped,
  isTokenShaped,
  itemTypeOf,
  receiptFacts,
  referenceOf,
} from "../documents.rules";
import { hashToken, newToken } from "../documents.utils";
import type { receipts } from "../models";
import type { ReceiptCounters } from "./receipt-counters.service";

export type ReceiptDocument = ReadDocumentOf<typeof receipts>;

// A receipt as its author reads it: the token is set when this call issued the
// receipt, and null when it was issued before (only its hash is kept).
export type ReceiptView = ReceiptDocument & {
  verificationToken: string | null;
};

// What the public check says: valid or not, the day it was issued and the type
// of the item. Nothing of the holder, the number or the place.
export type ReceiptCheck =
  | { valid: true; issuedOn: string; itemType: string }
  | { valid: false; issuedOn: null; itemType: null };

const INVALID: ReceiptCheck = { valid: false, issuedOn: null, itemType: null };

export interface ReceiptsDeps {
  now: Now;
  counters: ReceiptCounters;
}

// The loss receipts of lost listings (spec §5.14): issued once per listing,
// checked by anyone who holds the reference and the token.
export class ReceiptsService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly deps: ReceiptsDeps,
  ) {}

  // The receipt of a listing, issued on the first call. A second call, and the
  // loser of two parallel first calls, get the same receipt without its token.
  async issue(viewer: Viewer, listing: ListingDocument): Promise<ReceiptView> {
    if (listing.kind !== "LOST") throw notLost();
    if (!hasBeenPublished(listing)) throw notPublished();
    const known = await this.ofListing(listing);
    if (known !== undefined) return { ...known, verificationToken: null };
    const issuedAt = this.deps.now();
    const year = issuedAt.getUTCFullYear();
    const sequence = await this.deps.counters.next(listing.countryCode, year);
    const token = newToken();
    try {
      const made = await this.mongo.as(viewer.id).db.receipts.create({
        listingId: listing._id,
        authorId: listing.authorId,
        reference: referenceOf(listing.countryCode, year, sequence),
        countryCode: listing.countryCode,
        year,
        sequence,
        tokenHash: hashToken(token),
        facts: receiptFacts(listing),
        issuedAt,
      });
      return { ...made, verificationToken: token };
    } catch (error) {
      if (!isDuplicate(error)) throw error;
    }
    const winner = await this.ofListing(listing);
    if (winner === undefined) throw new Error("receipt lost after a duplicate");
    return { ...winner, verificationToken: null };
  }

  // Whether `token` is the one of the receipt `reference`. A text of the wrong
  // shape names nothing and reads nothing; an unknown reference and a wrong
  // token are the same answer.
  async verify(reference: string, token: string): Promise<ReceiptCheck> {
    if (!isReferenceShaped(reference) || !isTokenShaped(token)) return INVALID;
    const receipt = await this.mongo.db.receipts.findFirst({ reference });
    if (receipt === undefined) return INVALID;
    if (!sameHash(receipt.tokenHash, hashToken(token))) return INVALID;
    return {
      valid: true,
      issuedOn: receipt.issuedAt.toISOString().slice(0, 10),
      itemType: itemTypeOf(receipt.facts),
    };
  }

  private ofListing(listing: ListingDocument) {
    return this.mongo.db.receipts.findFirst({ listingId: listing._id });
  }
}
