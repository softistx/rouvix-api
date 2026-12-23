import { isObjectIdString } from "@softistx/mongo";
import type { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import type { AppMongo } from "@/config/db";
import { dayOfString, PHOTO_KIND } from "@/modules/listings";
import { DOCUMENT_KIND } from "@/modules/organisations";
import { isDuplicate } from "@/shared/duplicate-key";
import { invalidInput } from "@/shared/errors";
import { scoped } from "@/tenancy";
import { entryNotFound, invalidStatus, lockedOn } from "../register.errors";
import {
  dateIssues,
  entryDocumentIssues,
  FROM,
  isPublishedEdit,
  photoIssues,
} from "../register.rules";
import { eventOf, patchOf } from "../register.utils";
import type {
  EditInput,
  IntakeInput,
  RegisterDeps,
  RegisterEntryDocument,
} from "./register.types";
import { RegisterAttachments } from "./register-attachments.service";

const ATTEMPTS = 5;

// The entries of an organisation's register, read and written through
// `scoped()`, so another organisation's entry is found by nobody: one entry,
// the intake that numbers it and the edit of what the agents state.
export class RegisterEntries {
  private readonly attachments: RegisterAttachments;

  constructor(
    private readonly mongo: AppMongo,
    private readonly deps: Pick<
      RegisterDeps,
      "listings" | "organisations" | "now"
    >,
  ) {
    this.attachments = new RegisterAttachments(mongo);
  }

  // The register as `viewer` writes it (stamps `createdBy`/`updatedBy`), still
  // through the organisation's scope.
  writer(viewer: Viewer, organisationId: ObjectId) {
    return scoped(this.mongo.as(viewer.id).db.registerEntries, organisationId);
  }

  of(organisationId: ObjectId) {
    return scoped(this.mongo.db.registerEntries, organisationId);
  }

  async get(organisationId: ObjectId, id: string) {
    if (!isObjectIdString(id)) throw entryNotFound();
    const found = await this.of(organisationId).findById(id);
    if (found === undefined) throw entryNotFound();
    return found;
  }

  // The entry read again, in its own organisation.
  current(entry: RegisterEntryDocument) {
    return this.get(entry.organisationId, entry._id.toHexString());
  }

  // Writes the next number of the register; two intakes racing for one number
  // meet the unique index and the loser takes the next. The input is checked
  // again on each attempt: a loser of a race for a document is refused.
  async intake(viewer: Viewer, organisationId: ObjectId, input: IntakeInput) {
    const foundAt = dayOfString(input.foundAt);
    const now = this.deps.now();
    const entries = this.of(organisationId);
    for (let attempt = 1; ; attempt++) {
      await this.check(viewer, { ...input, foundAt });
      const last = await entries.findFirst({}, { sort: { number: -1 } });
      try {
        return await this.writer(viewer, organisationId).create({
          number: (last?.number ?? 0) + 1,
          receivedAt: now,
          receivedFrom: input.receivedFrom ?? null,
          foundAt,
          categoryKey: input.categoryKey,
          title: input.title,
          description: input.description ?? null,
          photoKeys: input.photoKeys,
          documentKeys: input.documentKeys ?? [],
          storage: {
            shelf: input.storage?.shelf ?? null,
            box: input.storage?.box ?? null,
          },
          status: "STORED",
          events: [eventOf(viewer.id, "RECEIVED", now)],
        });
      } catch (error) {
        if (!isDuplicate(error) || attempt >= ATTEMPTS) throw error;
      }
    }
  }

  // Changes what the agents state of the entry, under the `version` they read.
  // A published entry changes only where it lies and who brought it: its words
  // and photos are its listing's. A photo the edit drops is deleted once
  // written, unless a listing or another entry holds it.
  async edit(
    viewer: Viewer,
    organisationId: ObjectId,
    id: string,
    input: EditInput,
    version: number,
  ) {
    const { written, dropped } = await lockedOn(async () => {
      const entry = await this.get(organisationId, id);
      if (!FROM.edit.includes(entry.status)) {
        throw invalidStatus(entry.status);
      }
      const patch = patchOf(input);
      if (
        entry.status === "PUBLISHED" &&
        !isPublishedEdit(Object.keys(patch))
      ) {
        throw invalidStatus(entry.status);
      }
      await this.check(viewer, { ...input, foundAt: patch.foundAt }, entry);
      const written = await this.writer(viewer, organisationId)
        .update(entry._id, {
          ...patch,
          events: [
            ...entry.events,
            eventOf(viewer.id, "EDITED", this.deps.now()),
          ],
          version,
        })
        // Another entry took a document meanwhile (the unique index).
        .catch((error) => {
          if (!isDuplicate(error)) throw error;
          throw invalidInput(
            entryDocumentIssues(input.documentKeys ?? [], new Set()),
          );
        });
      const dropped = entry.photoKeys.filter(
        (key) =>
          patch.photoKeys !== undefined && !patch.photoKeys.includes(key),
      );
      return { written, dropped };
    });
    await this.deps.listings.discardUnlisted(dropped);
    return written;
  }

  // The checks on the date, the photos and the documents. The entry's own keys
  // stay; a new one is the viewer's own upload.
  private async check(
    viewer: Viewer,
    input: {
      foundAt?: Date | undefined;
      photoKeys?: string[] | null | undefined;
      documentKeys?: string[] | null | undefined;
    },
    current?: RegisterEntryDocument,
  ) {
    const photos = input.photoKeys ?? [];
    const documents = input.documentKeys ?? [];
    const issues = [
      ...dateIssues(input.foundAt, this.deps.now()),
      ...photoIssues(photos, await this.freePhotos(viewer, photos, current)),
      ...entryDocumentIssues(
        documents,
        await this.freeDocuments(viewer, documents, current),
      ),
    ];
    if (issues.length > 0) throw invalidInput(issues);
  }

  private async freePhotos(
    viewer: Viewer,
    keys: readonly string[],
    current?: RegisterEntryDocument,
  ) {
    const mine = await this.uploadedBy(viewer, keys, PHOTO_KIND);
    return new Set([...(current?.photoKeys ?? []), ...mine]);
  }

  // A new document is also on no verification request and no other entry.
  private async freeDocuments(
    viewer: Viewer,
    keys: readonly string[],
    current?: RegisterEntryDocument,
  ) {
    const own = current?.documentKeys ?? [];
    const mine = await this.uploadedBy(viewer, keys, DOCUMENT_KIND);
    const [requested, carried] = await Promise.all([
      this.deps.organisations.documentKeysOnRequests(mine),
      this.attachments.documentKeysCarried(mine, current?._id.toHexString()),
    ]);
    return new Set([
      ...own,
      ...mine.filter((key) => !requested.has(key) && !carried.has(key)),
    ]);
  }

  // The keys among `keys` the viewer uploaded to the kind.
  private async uploadedBy(
    viewer: Viewer,
    keys: readonly string[],
    kind: string,
  ) {
    const rows = await Promise.all(
      keys.map(
        async (key) => [key, await this.deps.listings.upload(key)] as const,
      ),
    );
    return rows
      .filter(([, row]) => row?.accountId === viewer.id && row.kind === kind)
      .map(([key]) => key);
  }
}
