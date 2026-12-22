import type { ReadDocumentOf } from "@softistx/mongo";
import { isObjectIdString } from "@softistx/mongo";
import type { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import type { AppMongo } from "@/config/db";
import type { ClaimsService } from "@/modules/claims";
import type { CategoriesService } from "@/modules/config";
import type { Directory } from "@/modules/conversations";
import type { HandoverDocument, HandoversService } from "@/modules/handovers";
import type { ListingContent, ListingsService } from "@/modules/listings";
import { dayOfString, PHOTO_KIND } from "@/modules/listings";
import { noLocation, type OrganisationDocument } from "@/modules/organisations";
import type { Now } from "@/shared/dates";
import { isDuplicate } from "@/shared/duplicate-key";
import { invalidInput } from "@/shared/errors";
import { toConnection } from "@/shared/pagination";
import { scoped } from "@/tenancy";
import type {
  RegisterStatus,
  registerEntries,
  TransferTarget,
} from "../models";
import { claimantNameLoader } from "../register.data-loader";
import {
  entryNotFound,
  handoverNotFound,
  invalidStatus,
  lockedOn,
  publishLimit,
  tooEarly,
} from "../register.errors";
import {
  dateIssues,
  destructionDue,
  FROM,
  isPublishedEdit,
  MAX_OPEN_UNVERIFIED,
  photoIssues,
  rangeIssues,
} from "../register.rules";
import {
  dueForDestruction,
  type EntryFilter,
  entriesFilter,
  hasSearch,
  type RegisterQueue,
} from "../register.search";
import { eventOf, listingContentOf, patchOf } from "../register.utils";

export type RegisterEntryDocument = ReadDocumentOf<typeof registerEntries>;

export interface RegisterDeps {
  listings: Pick<
    ListingsService,
    | "declare"
    | "close"
    | "upload"
    | "countOpenOfOrganisation"
    | "claimableIdsOfOrganisation"
  >;
  handovers: Pick<
    HandoversService,
    "find" | "confirm" | "openOfListing" | "agreedOfListing"
  >;
  categories: Pick<CategoriesService, "list">;
  // Read through a function: the claims are wired after the register.
  claims: () => Pick<ClaimsService, "countWaiting" | "waitingListingIds">;
  // The names the conversations show (identity port).
  directory: Pick<Directory, "profile">;
  now: Now;
}

// What an intake states: the item and where it is kept. `foundAt` is the day
// it was found (`YYYY-MM-DD`).
export interface IntakeInput {
  receivedFrom?: string | null | undefined;
  foundAt: string;
  categoryKey: string;
  title: string;
  description?: string | null | undefined;
  photoKeys: string[];
  storage?:
    | { shelf?: string | null | undefined; box?: string | null | undefined }
    | null
    | undefined;
}

// A field given is the new value; `null` clears `receivedFrom` and
// `description` and is "absent" for the required ones.
export interface EditInput {
  receivedFrom?: string | null | undefined;
  foundAt?: string | null | undefined;
  categoryKey?: string | null | undefined;
  title?: string | null | undefined;
  description?: string | null | undefined;
  photoKeys?: string[] | null | undefined;
  storage?: IntakeInput["storage"];
}

// What publishing as a FOUND listing adds: what the register does not hold.
export type PublishInput = Pick<
  ListingContent,
  "attributes" | "questions" | "documentType"
> & { photoKeys?: string[] | null | undefined };

const ATTEMPTS = 5;

// The register of an organisation (spec §5.12): the items it received, each
// numbered in order, with its history. Every read and write goes through
// `scoped()`, so another organisation's entry is found by nobody. A status
// change is one conditional write on the status it leaves, so two agents
// acting at once leave one winner and one `invalid-status`. Who may use it is
// the resolver's guard (an agent of the organisation).
export class RegisterService {
  private readonly names: ReturnType<typeof claimantNameLoader>;

  constructor(
    private readonly mongo: AppMongo,
    private readonly deps: RegisterDeps,
  ) {
    this.names = claimantNameLoader(deps.directory);
  }

  // The register as `viewer` writes it (stamps `createdBy`/`updatedBy`), still
  // through the organisation's scope.
  private writer(viewer: Viewer, organisationId: ObjectId) {
    return scoped(this.mongo.as(viewer.id).db.registerEntries, organisationId);
  }

  private of(organisationId: ObjectId) {
    return scoped(this.mongo.db.registerEntries, organisationId);
  }

  // The entries a queue stands for, by the rules `queues` counts with.
  private async queued(
    organisation: OrganisationDocument,
    queue: RegisterQueue,
  ) {
    if (queue === "DUE_FOR_DESTRUCTION") {
      const delay = organisation.destructionDelayDays;
      return dueForDestruction(this.deps.now(), delay);
    }
    const listingIds = await this.deps.listings.claimableIdsOfOrganisation(
      organisation._id,
    );
    const waiting = await this.deps.claims().waitingListingIds(listingIds);
    return { listingId: { $in: waiting } };
  }

  async list(
    organisation: OrganisationDocument,
    page: { first: number; after: string | null | undefined },
    asked: EntryFilter = {},
  ) {
    const entries = this.of(organisation._id);
    const issues = rangeIssues(asked.receivedAfter, asked.receivedBefore);
    if (issues.length > 0) throw invalidInput(issues);
    const categories = hasSearch(asked.search)
      ? await this.deps.categories.list(true)
      : [];
    const queued = asked.queue
      ? await this.queued(organisation, asked.queue)
      : undefined;
    const filter = entriesFilter(asked, categories, queued);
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

  // The handover agreed on a published entry, with the name its conversation
  // shows: what an agent needs to hand the item over. `null` when none.
  async pendingHandover(entry: RegisterEntryDocument) {
    if (entry.status !== "PUBLISHED" || !entry.listingId) return null;
    const handover = await this.deps.handovers.agreedOfListing(
      entry.organisationId,
      entry.listingId,
    );
    if (!handover) return null;
    const claimantName = await this.names.load(handover.claimantId);
    return { handover, claimantName };
  }

  // What waits for the organisation's agents. "Due" is the rule `destroy`
  // applies, read by date: the nightly mark lags it by up to a day.
  async queues(organisation: OrganisationDocument) {
    const listingIds = await this.deps.listings.claimableIdsOfOrganisation(
      organisation._id,
    );
    const due = dueForDestruction(
      this.deps.now(),
      organisation.destructionDelayDays,
    );
    // The clause the list filters by, so its count and its rows agree.
    const waiting = await this.queued(organisation, "WAITING_CLAIM");
    const entries = this.of(organisation._id);
    const [
      waitingClaimCount,
      entriesWithWaitingClaimCount,
      entriesDueForDestructionCount,
    ] = await Promise.all([
      this.deps.claims().countWaiting(listingIds),
      entries.count(waiting),
      entries.count(due),
    ]);
    return {
      waitingClaimCount,
      entriesWithWaitingClaimCount,
      entriesDueForDestructionCount,
    };
  }

  async get(organisationId: ObjectId, id: string) {
    if (!isObjectIdString(id)) throw entryNotFound();
    const found = await this.of(organisationId).findById(id);
    if (found === undefined) throw entryNotFound();
    return found;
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
      this.assertFrom(entry, "edit");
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
      const written = await this.writer(viewer, organisationId).update(
        entry._id,
        {
          ...patch,
          events: [
            ...entry.events,
            eventOf(viewer.id, "EDITED", this.deps.now()),
          ],
          version,
        },
      );
      return written;
    });
  }

  // Until the badge is granted, the register keeps a few items open at once.
  private async overCap(organisation: OrganisationDocument, op: ">" | ">=") {
    if (organisation.verifiedAt !== null) return false;
    const open = await this.deps.listings.countOpenOfOrganisation(
      organisation._id,
    );
    return op === ">="
      ? open >= MAX_OPEN_UNVERIFIED
      : open > MAX_OPEN_UNVERIFIED;
  }

  // Publishes the entry as a FOUND listing the organisation is the finder of,
  // kept at its address (it needs a map point). The listing is declared first;
  // the entry follows in one conditional write, and a loser of a race closes
  // the listing it declared.
  async publish(
    viewer: Viewer,
    organisation: OrganisationDocument,
    id: string,
    input: PublishInput,
  ) {
    const entry = await this.get(organisation._id, id);
    this.assertFrom(entry, "publish");
    const content = listingContentOf(
      entry,
      organisation,
      input,
      input.photoKeys ?? entry.photoKeys,
    );
    if (content === null) throw noLocation();
    if (await this.overCap(organisation, ">=")) {
      throw publishLimit(MAX_OPEN_UNVERIFIED);
    }
    const listing = await this.deps.listings.declare(
      viewer,
      { ...content, kind: "FOUND", publish: true },
      organisation._id,
    );
    // The check above is soft under a race: recount once declared, and the
    // listing that tips the organisation over the cap is closed again.
    if (await this.overCap(organisation, ">")) {
      await this.deps.listings.close(
        viewer,
        listing._id.toHexString(),
        "OTHER",
      );
      throw publishLimit(MAX_OPEN_UNVERIFIED);
    }
    const changed = await this.move(viewer, entry, "publish", "PUBLISHED", {
      listingId: listing._id,
      ...(input.photoKeys && { photoKeys: input.photoKeys }),
    });
    if (!changed) {
      await this.deps.listings.close(
        viewer,
        listing._id.toHexString(),
        "OTHER",
      );
      throw invalidStatus((await this.get(organisation._id, id)).status);
    }
    return this.get(organisation._id, id);
  }

  // Records the handover of a published item: the finder side confirms the
  // agreed handover with the code the claimant reads out (the handovers'
  // own attempts limit and settling), then the entry is marked handed over.
  async handOver(
    viewer: Viewer,
    organisationId: ObjectId,
    id: string,
    handoverId: string,
    code: string,
  ) {
    const entry = await this.get(organisationId, id);
    this.assertFrom(entry, "handOver");
    const handover = isObjectIdString(handoverId)
      ? await this.deps.handovers.find(handoverId)
      : undefined;
    if (
      handover === undefined ||
      entry.listingId === null ||
      !handover.listingId.equals(entry.listingId) ||
      handover.orgId === null ||
      !handover.orgId.equals(organisationId)
    ) {
      throw handoverNotFound();
    }
    // Confirming settles the listing and tells the register (`handedOver`,
    // through the handovers' port): a handover already confirmed, by the
    // generic mutation or by an earlier try of this one, only finishes here.
    const confirmed =
      handover.status === "CONFIRMED"
        ? handover
        : await this.deps.handovers.confirm(viewer, handover, code);
    return this.finish(viewer, entry, confirmed.claimantId);
  }

  // The entry handed over to `claimantId`: one conditional write; an entry
  // already handed over (the port got there first) is the answer.
  private async finish(
    viewer: Viewer,
    entry: RegisterEntryDocument,
    claimantId: string,
  ) {
    const changed = await this.move(viewer, entry, "handOver", "HANDED_OVER", {
      handedOverTo: claimantId,
    });
    const current = await this.get(
      entry.organisationId,
      entry._id.toHexString(),
    );
    if (!changed && current.status !== "HANDED_OVER") {
      throw invalidStatus(current.status);
    }
    return current;
  }

  // The handovers' port: a handover of the organisation's item was confirmed
  // (by `confirmHandover` or by `handOver`), so its published entry is marked.
  // The entry may have moved on meanwhile; nothing is thrown at the confirmer.
  async handedOver(viewer: Viewer, handover: HandoverDocument) {
    if (handover.orgId === null) return;
    const entry = await this.of(handover.orgId).findFirst({
      listingId: handover.listingId,
    });
    if (entry === undefined || entry.status !== "PUBLISHED") return;
    await this.finish(viewer, entry, handover.claimantId).catch((error) =>
      console.error(
        `rouvix-api: register entry ${entry.number} hand over failed:`,
        error,
      ),
    );
  }

  // Passes the item on, to the police or to the authority that issued it; its
  // listing, if any, is closed.
  async transfer(
    viewer: Viewer,
    organisationId: ObjectId,
    id: string,
    to: TransferTarget,
  ) {
    const entry = await this.get(organisationId, id);
    this.assertFrom(entry, "transfer");
    await this.passOn(
      viewer,
      entry,
      "transfer",
      "TRANSFERRED",
      { transferredTo: to },
      to,
    );
    return this.get(organisationId, id);
  }

  // Destroys the item once the organisation's own delay has passed since it
  // was received; its listing, if any, is closed.
  async destroy(
    viewer: Viewer,
    organisation: OrganisationDocument,
    id: string,
  ) {
    const entry = await this.get(organisation._id, id);
    this.assertFrom(entry, "destroy");
    const delay = organisation.destructionDelayDays;
    if (
      destructionDue(entry.receivedAt, delay).getTime() >
      this.deps.now().getTime()
    ) {
      throw tooEarly(delay);
    }
    await this.passOn(viewer, entry, "destroy", "DESTROYED", {});
    return this.get(organisation._id, id);
  }

  // Transfers or destroys a published or stored item. An item whose handover
  // is agreed or confirmed is refused before anything is written. The status
  // is then written and the handover looked at again: one that was agreed
  // meanwhile wins, the write is undone and a confirmed handover finished (the
  // compensation). So a confirmed handover never sits beside a transferred or
  // destroyed entry, whoever wins the race.
  private async passOn(
    viewer: Viewer,
    entry: RegisterEntryDocument,
    operation: "transfer" | "destroy",
    status: RegisterStatus,
    fields: Record<string, unknown>,
    detail: string | null = null,
  ) {
    await this.refuseOpenHandover(viewer, entry);
    const changed = await this.move(
      viewer,
      entry,
      operation,
      status,
      fields,
      detail,
    );
    if (!changed) throw invalidStatus((await this.current(entry)).status);
    if (await this.hasOpenHandover(entry)) {
      await this.undo(viewer, entry, status);
      await this.refuseOpenHandover(viewer, entry);
      throw invalidStatus((await this.current(entry)).status);
    }
    await this.closeListing(viewer, entry);
  }

  private current(entry: RegisterEntryDocument) {
    return this.get(entry.organisationId, entry._id.toHexString());
  }

  private async hasOpenHandover(entry: RegisterEntryDocument) {
    return (
      entry.listingId !== null &&
      (await this.deps.handovers.openOfListing(entry.listingId)) !== undefined
    );
  }

  // Refuses the change when the item's handover is agreed or confirmed; one
  // confirmed whose mark on the entry was lost is finished on the way.
  private async refuseOpenHandover(
    viewer: Viewer,
    entry: RegisterEntryDocument,
  ) {
    const open =
      entry.listingId === null
        ? undefined
        : await this.deps.handovers.openOfListing(entry.listingId);
    if (open === undefined) return;
    if (open.status === "CONFIRMED") {
      await this.finish(viewer, await this.current(entry), open.claimantId);
    }
    throw invalidStatus((await this.current(entry)).status);
  }

  private assertFrom(
    entry: RegisterEntryDocument,
    operation: keyof typeof FROM,
  ) {
    if (!FROM[operation].includes(entry.status)) {
      throw invalidStatus(entry.status);
    }
  }

  // The one conditional write of a status change: the entry must still be in a
  // status the operation starts from (and at the version read, which keeps the
  // history it appends to whole). Nothing written is `false`.
  private async move(
    viewer: Viewer,
    entry: RegisterEntryDocument,
    operation: keyof typeof FROM,
    status: RegisterStatus,
    fields: Record<string, unknown>,
    detail: string | null = null,
  ) {
    const type = status === "STORED" ? "RECEIVED" : status;
    const changed = await this.writer(viewer, entry.organisationId).updateMany(
      {
        _id: entry._id,
        status: { $in: [...FROM[operation]] },
        version: entry.version,
      },
      {
        $set: { status, ...fields },
        $push: { events: eventOf(viewer.id, type, this.deps.now(), detail) },
      },
    );
    return changed > 0;
  }

  // Takes back a transfer or a destroy this call just wrote: the status goes
  // back to PUBLISHED and the event it appended is dropped.
  private async undo(
    viewer: Viewer,
    entry: RegisterEntryDocument,
    from: RegisterStatus,
  ) {
    await this.writer(viewer, entry.organisationId).updateMany(
      { _id: entry._id, status: from },
      {
        $set: { status: "PUBLISHED", transferredTo: null },
        $pop: { events: 1 },
      },
    );
  }

  // A transferred or destroyed item's listing comes down; a failure is logged
  // and leaves the register's record standing.
  private async closeListing(viewer: Viewer, entry: RegisterEntryDocument) {
    if (entry.listingId === null) return;
    try {
      await this.deps.listings.close(
        viewer,
        entry.listingId.toHexString(),
        "GIVEN_UP",
      );
    } catch (error) {
      console.error(
        `rouvix-api: register entry ${entry.number} listing close failed:`,
        error,
      );
    }
  }

  // The pure checks on the date and the photos, the photos being the viewer's
  // own uploads that no entry of the register carries (the entry's own stay).
  private async check(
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
