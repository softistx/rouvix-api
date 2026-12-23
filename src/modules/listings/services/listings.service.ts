import type { ReadDocumentOf } from "@softistx/mongo";
import type { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import type { AppMongo } from "@/config/db";
import {
  type CategoriesService,
  type CountriesService,
  countryNotFound,
} from "@/modules/config";
import type { Now } from "@/shared/dates";
import { invalidInput } from "@/shared/errors";
import { toConnection } from "@/shared/pagination";
import {
  extensionLimit,
  invalidStatus,
  listingNotFound,
  locked,
} from "../listings.errors";
import { PHOTO_KIND } from "../listings.media";
import { ENDED_STATUSES } from "../listings.retention";
import {
  addDays,
  CLOSABLE_STATUSES,
  dayOf,
  dayOfString,
  EDITABLE_STATUSES,
  LISTING_DAYS,
  type ListingContent,
  MAX_EXTENSIONS,
  PUBLIC_STATUSES,
  storedFields,
} from "../listings.utils";
import type { CloseReason, ListingKind, listings } from "../models";
import {
  closingPhotos,
  contentIssues,
  NO_ID_FIELDS,
  processesAgain,
} from "../rules";
import type { PhotosService } from "./photos.service";

export type ListingDocument = ReadDocumentOf<typeof listings>;

export interface DeclareInput extends ListingContent {
  kind: ListingKind;
  // Names this declaration: the same author and key answer the same listing.
  clientKey?: string | null | undefined;
  publish?: boolean | undefined;
}

export interface ListingDeps {
  countries: Pick<CountriesService, "active">;
  categories: Pick<CategoriesService, "find">;
  photos: PhotosService;
  now: Now;
  // Runs what nobody waits for after the answer (the photo job).
  background: { run(name: string, task: () => Promise<unknown>): void };
  // The embedding job (src/modules/ai), run after the photo job: it never
  // throws, a listing it could not embed is searched by its words.
  indexing: { index(listingId: string): Promise<void> };
  // The claims of a listing that closes or is taken down are settled: their
  // selfies go and the claims still waiting expire (src/modules/claims).
  claims: { settle(listingId: string): Promise<void> };
}

// Photo keys a caller vouches for beside the viewer's own uploads.
export interface TrustedPhotos {
  trustedKeys?: readonly string[];
}

// The listings: the declaration of a lost or a found item (spec §5.3). Writes
// lock on the version; the content is checked by the pure rules over what this
// service looks up (the category, the country, the photos the author uploaded).
// Who may edit is the guard's (`requireListingEditor`), asked before any call
// here that changes a listing.
export class ListingsService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly deps: ListingDeps,
  ) {}

  find(id: string) {
    return this.mongo.db.listings.findById(id);
  }

  // A listing that was not taken down: what its author reads and edits.
  async findLive(id: string) {
    const listing = await this.find(id);
    return listing?.status === "REMOVED" ? undefined : listing;
  }

  // The upload row of a media key (who made it, of which kind), for the
  // modules that attach an upload of their own kind to a record.
  upload(key: string) {
    return this.mongo.db.listingUploads.findById(key);
  }

  // The uploads of a kind older than `before` (an orphan sweep reads them).
  // Paged by key after `after`, so a sweep walks them all.
  orphanUploads(
    kind: string,
    before: Date,
    after: string | null,
    limit: number,
  ) {
    return this.mongo.db.listingUploads.findMany({
      filter: {
        kind,
        createdAt: { $lte: before },
        ...(after !== null && { _id: { $gt: after } }),
      },
      limit,
      sort: { _id: 1 },
    });
  }

  // The listings that ended on or before `cutoff` (a listing with no close
  // date by its last write), by id after `after`: the chat purge's pages.
  endedBefore(cutoff: Date, after: ObjectId | null, limit: number) {
    return this.mongo.db.listings.findMany({
      filter: {
        status: { $in: [...ENDED_STATUSES] },
        $or: [
          { closedAt: { $lte: cutoff } },
          { closedAt: null, updatedAt: { $lte: cutoff } },
        ],
        ...(after !== null && { _id: { $gt: after } }),
      },
      sort: { _id: 1 },
      limit,
    });
  }

  // Forgets an upload: its key cannot be used again (the retention sweeps').
  async dropUpload(key: string) {
    await this.mongo.db.listingUploads.deleteMany({ _id: key });
  }

  // Whether a media key is the photo of an ID document, or one the OCR found
  // ID-like: what the remote photo guard refuses to send (src/modules/ai).
  async isIdPhoto(key: string): Promise<boolean> {
    const listing = await this.mongo.db.listings.findFirst({
      "photos.key": key,
    });
    if (listing === undefined) return false;
    return (
      listing.documentType !== null ||
      listing.photos.some((p) => p.key === key && p.blurredKey !== null)
    );
  }

  // A listing a visitor may read: open or claimed.
  async publicById(id: string) {
    const listing = await this.find(id);
    if (!listing || !PUBLIC_STATUSES.includes(listing.status)) {
      throw listingNotFound();
    }
    return listing;
  }

  // Those of these listings a visitor may read, in one query.
  publicByIds(ids: readonly ObjectId[]) {
    return this.mongo.db.listings.findMany({
      filter: { _id: { $in: [...ids] }, status: { $in: PUBLIC_STATUSES } },
    });
  }

  // How many found items an organisation holds open to the public.
  countOpenOfOrganisation(orgId: ObjectId) {
    return this.mongo.db.listings.count({
      orgId,
      kind: "FOUND",
      status: "OPEN",
    });
  }

  // The ids of an organisation's found items a claim may still wait on: open,
  // or claimed by another with the rest unanswered.
  async claimableIdsOfOrganisation(orgId: ObjectId) {
    const found = await this.mongo.db.listings.findMany({
      filter: {
        orgId,
        kind: "FOUND",
        status: { $in: ["OPEN", "CLAIMED"] },
      },
      projection: { _id: 1 },
    });
    return found.map((listing) => listing._id);
  }

  // The found items an organisation's register holds open to the public, the
  // newest first: what its public page lists.
  async openOfOrganisation(
    orgId: ObjectId,
    page: { first: number; after: string | null | undefined },
  ) {
    const filter = { orgId, kind: "FOUND" as const, status: "OPEN" as const };
    const [items, total] = await Promise.all([
      this.mongo.db.listings.paginateByCursor({
        filter,
        limit: page.first,
        after: page.after ?? null,
        orderBy: "createdAt",
        direction: "desc",
      }),
      this.mongo.db.listings.count(filter),
    ]);
    return toConnection(page.after, items, total);
  }

  async mine(
    viewer: Viewer,
    page: { first: number; after: string | null | undefined },
  ) {
    const filter = { authorId: viewer.id, status: { $ne: "REMOVED" as const } };
    const [items, total] = await Promise.all([
      this.mongo.db.listings.paginateByCursor({
        filter,
        limit: page.first,
        after: page.after ?? null,
        orderBy: "createdAt",
        direction: "desc",
      }),
      this.mongo.db.listings.count(filter),
    ]);
    return toConnection(page.after, items, total);
  }

  // Declares a listing, a draft or published at once. `orgId` is the
  // organisation's register the viewer is an agent of (the resolver's guard).
  // A `clientKey` already used answers its listing, and so does the loser of
  // two concurrent sends: whatever refused it (the unique index, the photo
  // the winner took), the key is read again first.
  // `trusted` is what a caller inside the API already holds for this listing
  // (the register: its entry's own photos, whoever of its agents publishes).
  // Never built from a request's input.
  declare(
    viewer: Viewer,
    input: DeclareInput,
    orgId: ObjectId | null,
    trusted: TrustedPhotos = {},
  ) {
    const clientKey = input.clientKey?.toLowerCase() ?? null;
    // Locked so that two declarations racing for one photo key meet the unique
    // index (`photos.key`), the loser reading the key as taken.
    return locked(false, async () => {
      const replayed = await this.declaredAs(viewer, clientKey);
      if (replayed) return replayed;
      try {
        return await this.createDeclared(
          viewer,
          input,
          orgId,
          clientKey,
          trusted,
        );
      } catch (error) {
        const winner = await this.declaredAs(viewer, clientKey);
        if (winner) return winner;
        throw error;
      }
    });
  }

  // The listing the author already declared under this key; a removed one is
  // not found, and is never declared again.
  private async declaredAs(viewer: Viewer, clientKey: string | null) {
    if (clientKey === null) return null;
    const listing = await this.mongo.db.listings.findFirst({
      authorId: viewer.id,
      clientKey,
    });
    if (listing?.status === "REMOVED") throw listingNotFound();
    return listing;
  }

  private async createDeclared(
    viewer: Viewer,
    input: DeclareInput,
    orgId: ObjectId | null,
    clientKey: string | null,
    trusted: TrustedPhotos,
  ) {
    const fields = await this.fieldsOf(
      viewer,
      input,
      input.kind,
      null,
      orgId,
      false,
      trusted,
    );
    const published = input.publish === true ? this.publishing(fields) : {};
    const created = await this.mongo.as(viewer.id).db.listings.create({
      kind: input.kind,
      authorId: viewer.id,
      orgId,
      status: "DRAFT",
      clientKey,
      ...fields,
      ...published,
    });
    this.settleLater(created);
    return created;
  }

  // Replaces the listing's content (stated whole), under `version`; `publish`
  // takes a draft public. Only a draft, a pending or an open listing changes.
  // An ID document's photos are processed again from the start when its
  // document type changes or one of them goes (its fields were read from them
  // all): their blurred copies and fields are dropped, the job reads them anew.
  update(
    viewer: Viewer,
    id: string,
    content: ListingContent,
    version: number,
    publish: boolean | undefined,
  ) {
    return locked(true, async () => {
      const listing = await this.reread(id);
      this.assertStatus(listing, EDITABLE_STATUSES);
      const removed = listing.photos.filter(
        (photo) => !content.photoKeys.includes(photo.key),
      );
      const again = processesAgain(listing, content, removed.length > 0);
      const fields = await this.fieldsOf(
        viewer,
        content,
        listing.kind,
        listing,
        listing.orgId,
        again,
      );
      const publishing =
        publish === true && listing.status === "DRAFT"
          ? this.publishing(fields)
          : {};
      const written = await this.mongo.as(viewer.id).db.listings.update(id, {
        ...fields,
        ...publishing,
        ...(again && NO_ID_FIELDS),
        // An ID document's text is never embedded: a listing turned into one
        // loses the vector it had.
        ...(content.documentType && { embedding: null }),
        version,
      });
      await this.deps.photos.discard(
        removed,
        listing.documentType ?? content.documentType ?? null,
      );
      if (again)
        await this.deps.photos.discardBlurred(
          listing.photos.filter((photo) => !removed.includes(photo)),
        );
      this.settleLater(written);
      return written;
    });
  }

  // Deletes the photos a register entry let go of that no listing carries; the
  // photo service keeps those another entry still holds.
  async discardUnlisted(keys: readonly string[]) {
    if (keys.length === 0) return;
    const carriers = await this.mongo.db.listings.findMany({
      filter: { "photos.key": { $in: [...keys] } },
    });
    const listed = new Set(carriers.flatMap((l) => l.photos.map((p) => p.key)));
    await this.deps.photos.discard(
      keys
        .filter((key) => !listed.has(key))
        .map((key) => ({ key, status: "READY", blurredKey: null })),
      null,
    );
  }

  // Adds 90 days to an open listing, three times at most.
  extend(viewer: Viewer, id: string) {
    return locked(false, async () => {
      const listing = await this.reread(id);
      this.assertStatus(listing, ["OPEN"]);
      if (listing.extendedCount >= MAX_EXTENSIONS) {
        throw extensionLimit(MAX_EXTENSIONS);
      }
      return this.mongo.as(viewer.id).db.listings.update(id, {
        expiresAt: addDays(listing.expiresAt ?? this.deps.now(), LISTING_DAYS),
        extendedCount: listing.extendedCount + 1,
        expiryReminderAt: null,
        version: listing.version,
      });
    });
  }

  // An open listing whose claim the finder accepted becomes `CLAIMED`.
  markClaimed(viewer: Viewer, id: string) {
    return locked(false, async () => {
      const listing = await this.reread(id);
      this.assertStatus(listing, ["OPEN"]);
      return this.mongo.as(viewer.id).db.listings.update(id, {
        status: "CLAIMED",
        version: listing.version,
      });
    });
  }

  // Closes the listing for a reason. An ID document's photos go with it, and
  // its fields (spec §4.2, §7): the ID image does not outlive the listing. An
  // object's photos stay, but those the OCR found ID-like.
  close(viewer: Viewer, id: string, reason: CloseReason) {
    return locked(false, async () => {
      const listing = await this.reread(id);
      this.assertStatus(listing, CLOSABLE_STATUSES);
      const { kept, gone } = closingPhotos(listing);
      const closed = await this.mongo.as(viewer.id).db.listings.update(id, {
        status: "CLOSED",
        closedReason: reason,
        closedAt: this.deps.now(),
        photos: kept,
        ...NO_ID_FIELDS,
        version: listing.version,
      });
      await this.deps.photos.discard(gone, listing.documentType);
      await this.deps.claims.settle(id);
      return closed;
    });
  }

  // Takes the listing down for good: out of every read, its photos and any
  // ID field removed.
  remove(viewer: Viewer, id: string) {
    return locked(false, async () => {
      const listing = await this.reread(id);
      if (listing.status === "REMOVED") throw listingNotFound();
      await this.mongo.as(viewer.id).db.listings.update(id, {
        status: "REMOVED",
        photos: [],
        embedding: null,
        ...NO_ID_FIELDS,
        version: listing.version,
      });
      await this.deps.photos.discard(listing.photos, listing.documentType);
      await this.deps.claims.settle(id);
      return id;
    });
  }

  private async reread(id: string) {
    const listing = await this.find(id);
    if (listing === undefined) throw listingNotFound();
    return listing;
  }

  private assertStatus(
    listing: ListingDocument,
    allowed: readonly ListingDocument["status"][],
  ) {
    if (!allowed.includes(listing.status)) throw invalidStatus(listing.status);
  }

  // What publishing sets: a listing with photos is pending until the job has
  // processed them (it opens it); one without opens at once. 90 days from now.
  private publishing(fields: { photos: unknown[] }) {
    const now = this.deps.now();
    const waiting = fields.photos.length > 0;
    return {
      status: waiting ? ("PENDING" as const) : ("OPEN" as const),
      publishedAt: now,
      expiresAt: addDays(now, LISTING_DAYS),
    };
  }

  // Starts the jobs of a published listing, which nobody waits for: the photo
  // job when photos wait for it, then the embedding job, which embeds the text
  // of a listing that is open by then. A draft is private: its photos settle
  // and its text is embedded when it is published.
  private settleLater(listing: ListingDocument) {
    if (listing.status === "DRAFT") return;
    const photos =
      listing.status === "PENDING" ||
      listing.photos.some((photo) => photo.status === "PENDING");
    const id = listing._id.toHexString();
    this.deps.background.run("listing jobs", async () => {
      try {
        if (photos) await this.deps.photos.settleWithRetry(id);
      } finally {
        await this.deps.indexing.index(id);
      }
    });
  }

  // The stored fields of a content, once checked: one `invalid-input` with
  // every issue when it is not. `current` is the listing being replaced, whose
  // own photos stay attachable (and keep how they were processed, unless
  // `again`); `orgId` its organisation's register, if any.
  private async fieldsOf(
    viewer: Viewer,
    content: ListingContent,
    kind: ListingKind,
    current: ListingDocument | null,
    orgId: ObjectId | null,
    again = false,
    trusted: TrustedPhotos = {},
  ) {
    const country = await this.deps.countries.active(content.countryCode);
    if (!country) throw countryNotFound(content.countryCode);
    const category = await this.deps.categories.find(content.categoryKey);
    const free = await this.freeKeys(
      viewer,
      content.photoKeys,
      current,
      trusted.trustedKeys,
    );
    const issues = contentIssues(
      {
        kind,
        categoryKey: content.categoryKey,
        documentType: content.documentType,
        date: dayOfString(content.date),
        radiusM: content.place.radiusM,
        keptAt: content.place.keptAt,
        questionCount: content.questions.length,
        photoKeys: content.photoKeys,
        inRegister: orgId !== null,
      },
      {
        category:
          category?.active && category.parent === null ? category : undefined,
        documentTypes: country.documentTypes,
        today: dayOf(this.deps.now()),
        free,
      },
    );
    if (issues.length > 0) throw invalidInput(issues);
    const known = again ? [] : (current?.photos ?? []);
    return storedFields(content, new Map(known.map((p) => [p.key, p])));
  }

  // The keys the viewer uploaded, and the `trusted` ones, that no other listing
  // carries.
  private async freeKeys(
    viewer: Viewer,
    keys: readonly string[],
    current: ListingDocument | null,
    trusted: readonly string[] = [],
  ) {
    if (keys.length === 0) return new Set<string>();
    // The listing's own photos stay attachable to whoever edits it (its
    // author, or an agent of its organisation); a new key must be the
    // editor's own upload.
    const own = new Set(current?.photos.map((photo) => photo.key));
    const [uploads, attached] = await Promise.all([
      this.mongo.db.listingUploads.findMany({
        filter: {
          _id: { $in: [...keys] },
          accountId: viewer.id,
          kind: PHOTO_KIND,
        },
      }),
      this.mongo.db.listings.findMany({
        filter: {
          "photos.key": { $in: [...keys] },
          ...(current && { _id: { $ne: current._id } }),
        },
      }),
    ]);
    const taken = new Set(attached.flatMap((l) => l.photos.map((p) => p.key)));
    return new Set([
      ...own,
      ...[...trusted, ...uploads.map((upload) => upload._id)].filter(
        (key) => !taken.has(key),
      ),
    ]);
  }
}
