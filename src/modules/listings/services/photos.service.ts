import { type MediaBucket, mediaObjectKey } from "@softistx/alxia-media";
import { z } from "zod";
import type { AppMongo } from "@/config/db";
import { locked } from "../listings.errors";
import { PHOTO_FULL, PHOTO_KIND } from "../listings.media";
import {
  blurredKeysOf,
  blurredObjectKey,
  droppedKeysOf,
  objectKeysOf,
  renditionKeyOf,
  SETTLING_STATUSES,
  sameItems,
} from "../listings.utils";
import type { ListingPhoto } from "../models";
import { closingPhotos } from "../rules/photos.rules";
import type { IdDocumentsService } from "./id-documents.service";

const TIMEOUT_MS = 10_000;

// The register entries that carry a listing's photo keys (an entry and the
// listing published from it share them), the register's to read and write.
export interface EntryPhotos {
  carriersOfPhoto(key: string): Promise<readonly unknown[]>;
  releasePhotoKeys(keys: readonly string[]): Promise<void>;
}

// What the module does with the photo objects of its listings: settles a
// published listing's photos through the ID document pipeline, and removes
// objects. The media routes store the uploads (src/http/media.ts); the bucket
// is the private one, passed explicitly.
export class PhotosService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly bucket: MediaBucket,
    private readonly documents: IdDocumentsService,
    private readonly entries: EntryPhotos,
    private readonly pause: (ms: number) => Promise<void> = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms)),
  ) {}

  // The bytes of a photo the account uploaded (its stored rendition, a WebP),
  // for the one call that sends an object's photo off the VPS, through the
  // guard of src/modules/ai: undefined for a key the account did not upload, or
  // whose object is not there.
  async uploadedBytes(
    accountId: string,
    key: string,
  ): Promise<Uint8Array | undefined> {
    // A media key is a UUID: anything else names no upload.
    if (!z.uuid().safeParse(key).success) return undefined;
    const upload = await this.mongo.db.listingUploads.findById(key);
    if (
      upload === undefined ||
      upload.accountId !== accountId ||
      upload.kind !== PHOTO_KIND
    ) {
      return undefined;
    }
    const opened = await this.bucket.open(
      { key: mediaObjectKey(PHOTO_KIND, key, PHOTO_FULL) },
      { timeoutMs: TIMEOUT_MS },
    );
    if (opened === undefined) return undefined;
    return new Uint8Array(await new Response(opened.stream).arrayBuffer());
  }

  // Settles a listing's photos, as the background job after a publish does:
  // each pending photo goes through the ID document pipeline (read by the
  // local OCR, blurred when it is an ID's), a photo whose rendition is not
  // stored is dropped, and a pending listing with no pending photo left
  // opens. The pipeline runs once, before the write; the write is locked on
  // what it reads again, so a change in between (a removal, a close) is kept,
  // and the blurred copies it made of photos dropped meanwhile are removed.
  async settle(listingId: string): Promise<void> {
    const first = await this.mongo.db.listings.findById(listingId);
    if (first === undefined || first.status === "DRAFT") return;
    const checks = await this.documents.check(first);
    const leftovers = await locked(false, async () => {
      const listing = await this.mongo.db.listings.findById(listingId);
      // Gone, closed (its ID photos went with it), or its document type
      // changed meanwhile (its photos were reset, and that update's own job
      // checks them again): nothing applies, what the checks made is removed.
      if (
        listing === undefined ||
        !SETTLING_STATUSES.includes(listing.status) ||
        listing.documentType !== first.documentType
      ) {
        return [
          ...blurredKeysOf(checks.values()).map(blurredObjectKey),
          ...droppedKeysOf(checks),
        ];
      }
      const { orphans, dropped, ...fields } = this.documents.settled(
        listing,
        checks,
      );
      const left = [...orphans.map(blurredObjectKey), ...dropped];
      const opens =
        listing.status === "PENDING" &&
        fields.photos.every((photo) => photo.status === "READY");
      if (!opens && sameItems(fields.photos, listing.photos)) return left;
      await this.mongo.db.listings.update(listing._id, {
        ...fields,
        ...(opens && { status: "OPEN" as const }),
        // Locked on what was read: a write that came in between (a removal, a
        // close) makes this one read again instead of overwriting it.
        version: listing.version,
      });
      return left;
    });
    await this.discardObjects(leftovers);
  }

  // The job as the write starts it: a bucket that does not answer is tried
  // again, three times with a growing pause; past that the listing stays
  // pending and any later update of it settles it again.
  async settleWithRetry(listingId: string, attempts = 3): Promise<void> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.settle(listingId);
      } catch (error) {
        if (attempt >= attempts) throw error;
        await this.pause(attempt * 500);
      }
    }
  }

  // Lets go of the photos of a listing of `documentType` (their upload records
  // stay: the account's upload ledger for the hourly budget). Each blurred
  // copy is deleted. An object's photo keeps its stored rendition while a
  // register entry carries the key. An ID's (the rules of `closingPhotos`)
  // never outlives the listing: it is deleted, then, only once it is gone, the
  // entries drop the key, so a failed delete leaves them what to retry from.
  // Answers how many objects could not be removed (0: all that had to go are
  // gone), for the retention jobs, which keep a reference to what is there.
  async discard(photos: readonly ListingPhoto[], documentType: string | null) {
    const { kept, gone } = closingPhotos({ documentType, photos });
    const unheld: ListingPhoto[] = [];
    for (const photo of kept) {
      const carriers = await this.entries.carriersOfPhoto(photo.key);
      if (carriers.length === 0) unheld.push(photo);
    }
    const failed = await this.discardObjects(
      objectKeysOf([...unheld, ...gone]),
    );
    await this.entries.releasePhotoKeys(
      gone
        .filter((photo) => !failed.has(renditionKeyOf(photo.key)))
        .map((photo) => photo.key),
    );
    return failed.size;
  }

  // Removes the blurred copies alone: photos whose ID processing starts over.
  async discardBlurred(photos: readonly Pick<ListingPhoto, "blurredKey">[]) {
    await this.discardObjects(blurredKeysOf(photos).map(blurredObjectKey));
  }

  // Each object tried three times. One that still fails is logged and left
  // behind: the listing's own write has committed, and an orphan sweep (a
  // later slice) takes what remains.
  private async discardObjects(objectKeys: readonly string[]) {
    const failed = new Set<string>();
    for (const key of objectKeys) {
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          await this.bucket.delete({ key }, { timeoutMs: TIMEOUT_MS });
          break;
        } catch (error) {
          if (attempt === 3) {
            console.error(`rouvix-api: object ${key} not removed:`, error);
            failed.add(key);
          } else await this.pause(attempt * 200);
        }
      }
    }
    return failed;
  }
}
