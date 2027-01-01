# Listings and photos

Its other rules are in `AGENTS.md`, under the same heading.

- `listings` and `listingUploads` (`src/modules/listings`) are platform data owned by their
  author (`authorId`); `orgId` puts a listing in an organisation's register (its agents edit it)
  and is not a tenant field. Who edits is `requireListingEditor` (`src/auth/guards.ts`): the author
  or an agent of `orgId`; anybody else, and an unknown or removed listing, is the one 404
  `listings.errors.listing-not-found`.
- Photos go through `@softistx/alxia-media` (`/media/listing-photos`, `src/http/media.ts`): the
  only transport beside `/graphql`, over a private bucket (`S3_*`), a key never a URL, no presigned
  URL. The upload is sniffed (jpeg, png, webp, 8 MB), decoded and re-encoded as one WebP of 1600 px at
  most, which drops EXIF, GPS and XMP; the original is never stored. A listing carries only keys its
  author uploaded (`listingUploads`), each once. `Photo.status` is settled after the write by the
  background job (`PhotosService.settle`); a photo missing from the bucket is dropped. A moderator
  with a report they may open on a listing (`ReportEvidenceService`) reads its photos whatever its
  status, each read of a non-public one written to the audit log first (`listing-photo.read`, fails
  closed); an ID or ID-like photo stays its blurred copy.
- Photo suggestions (`suggestFromPhoto`) are limited per account (`suggestion-write` on the Throttle
  port, 20 a day, 5 at once, fails closed) and by the platform-wide `CLAUDE_DAILY_CAP`. A call refused
  for its category or an unknown photo takes nothing; the limit is taken before the OCR guard and the
  daily cap.
- Specs use `test/bucket.ts` (an in-memory bucket) and drawn pictures (`test/images.ts`), never a
  real photo or ID image.
- Writes of a listing replace its content whole (a field given is the new value) under `version`,
  as the config module's do, rather than patching: the author's form always holds the whole. A
  declaration reports the content's issues together; an unknown country is the one early refusal.
- An account may upload thirty photos an hour (counted per account, not yet on the Throttle port); an upload never
  attached to a listing is not swept yet (a later slice). A photo that fails to settle is retried
  three times by the job and left pending (any later update of the listing settles it again); the
  removal of an ID document's photos at close is tried three times per photo and a failure is
  logged, the orphan sweep taking what remains.
- A register entry and the listing published from it share photo keys, and entries are never
  deleted. When a listing lets a photo go (update, close, expiry, removal), its own reference
  goes; `PhotosService.discard`, through its `EntryPhotos` port, then decides for the object:
  - an object's photo keeps its stored rendition while an entry carries the key (the blurred
    copy, the listing's own, is always deleted), and the organisation's agents still read it;
  - an ID's (a document listing's, a photo the OCR found ID-like, or one never checked) never
    outlives the listing: it is deleted, and only once it is gone do the entries drop the key
    (a `$pull` that raises their version, so a stale edit is refused).
  - an entry edit that drops a key deletes the object when no listing and no other entry holds
    it.
- A found item may be kept at an organisation only in that organisation's register; `AT_POLICE` is
  the author's word until a safe place is linked to the listing.
