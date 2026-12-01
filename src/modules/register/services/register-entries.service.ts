import { isObjectIdString } from "@softistx/mongo";
import type { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import type { AppMongo } from "@/config/db";
import { dayOfString, PHOTO_KIND } from "@/modules/listings";
import { isDuplicate } from "@/shared/duplicate-key";
import { invalidInput } from "@/shared/errors";
import { toConnection } from "@/shared/pagination";
import { scoped } from "@/tenancy";
import type { RegisterStatus } from "../models";
import { entryNotFound, invalidStatus, lockedOn } from "../register.errors";
import {
  dateIssues,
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

const ATTEMPTS = 5;

// The entries of an organisation's register, read and written through
// `scoped()`, so another organisation's entry is found by nobody: the list, one
// entry, the intake that numbers it and the edit of what the agents state. The
// status changes are `RegisterMoves`.
export class RegisterEntries {
  constructor(
    private readonly mongo: AppMongo,
    private readonly deps: RegisterDeps,
  ) {}

  // The register as `viewer` writes it (stamps `createdBy`/`updatedBy`), still
  // through the organisation's scope.
  writer(viewer: Viewer, organisationId: ObjectId) {
    return scoped(this.mongo.as(viewer.id).db.registerEntries, organisationId);
  }

  private of(organisationId: ObjectId) {
    return scoped(this.mongo.db.registerEntries, organisationId);
  }

  async list(
    organisationId: ObjectId,
    page: { first: number; after: string | null | undefined },
    status?: RegisterStatus | null,
  ) {
    const entries = this.of(organisationId);
    const filter = status ? { status } : {};
    const [items, total] = await Promise.all([
      entries.paginateByCursor({
        filter,
        limit: page.first,
        after: page.after ?? null,
        orderBy: "number",
        direction: "desc",
      }),
      entries.count(filter),
    ]);
    return toConnection(page.after, items, total);
  }

  async get(organisationId: ObjectId, id: string) {
    if (!isObjectIdString(id)) throw entryNotFound();
    const found = await this.of(organisationId).findById(id);
    if (found === undefined) throw entryNotFound();
    return found;
  }

  // The entry reached through a row already read (its own organisation).
  current(entry: RegisterEntryDocument) {
    return this.get(entry.organisationId, entry._id.toHexString());
  }

  // The entry of an organisation that carries `listingId`, if any.
  byListing(organisationId: ObjectId, listingId: ObjectId) {
    return this.of(organisationId).findFirst({ listingId });
  }

  // Writes the next number of the register; two intakes racing for one number
  // meet the unique index and the loser takes the next.
  async intake(viewer: Viewer, organisationId: ObjectId, input: IntakeInput) {
    const foundAt = dayOfString(input.foundAt);
    const now = this.deps.now();
    await this.check(viewer, input.photoKeys, { foundAt });
    const entries = this.of(organisationId);
    for (let attempt = 1; ; attempt++) {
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
  // and photos are its listing's.
  edit(
    viewer: Viewer,
    organisationId: ObjectId,
    id: string,
    input: EditInput,
    version: number,
  ) {
    return lockedOn(async () => {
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
      await this.check(
        viewer,
        input.photoKeys ?? [],
        { foundAt: patch.foundAt },
        entry,
      );
      return this.writer(viewer, organisationId).update(entry._id, {
        ...patch,
        events: [
          ...entry.events,
          eventOf(viewer.id, "EDITED", this.deps.now()),
        ],
        version,
      });
    });
  }

  // The pure checks on the date and the photos, the photos being the viewer's
  // own uploads that no entry of the register carries (the entry's own stay).
  async check(
    viewer: Viewer,
    keys: readonly string[],
    input: { foundAt?: Date | undefined },
    current?: RegisterEntryDocument,
  ) {
    const issues = [
      ...dateIssues(input.foundAt, this.deps.now()),
      ...photoIssues(keys, await this.freeKeys(viewer, keys, current)),
    ];
    if (issues.length > 0) throw invalidInput(issues);
  }

  private async freeKeys(
    viewer: Viewer,
    keys: readonly string[],
    current?: RegisterEntryDocument,
  ) {
    const own = new Set(current?.photoKeys);
    const rows = await Promise.all(
      keys.map(
        async (key) => [key, await this.deps.listings.upload(key)] as const,
      ),
    );
    return new Set(
      rows
        .filter(
          ([key, row]) =>
            own.has(key) ||
            (row?.accountId === viewer.id && row.kind === PHOTO_KIND),
        )
        .map(([key]) => key),
    );
  }
}
