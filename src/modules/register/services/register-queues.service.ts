import type { OrganisationDocument } from "@/modules/organisations";
import { invalidInput } from "@/shared/errors";
import { toConnection } from "@/shared/pagination";
import { claimantLoader } from "../register.data-loader";
import { rangeIssues } from "../register.rules";
import {
  dueForDestruction,
  type EntryFilter,
  entriesFilter,
  hasSearch,
  type RegisterQueue,
} from "../register.search";
import type { RegisterDeps, RegisterEntryDocument } from "./register.types";
import type { RegisterEntries } from "./register-entries.service";

// What the agents look through: the register's list and its search, what waits
// for them (the queues) and the handover agreed on a published entry.
export class RegisterQueues {
  private readonly claimants: ReturnType<typeof claimantLoader>;

  constructor(
    private readonly entries: Pick<RegisterEntries, "of">,
    private readonly deps: Pick<
      RegisterDeps,
      "listings" | "handovers" | "categories" | "claims" | "directory" | "now"
    >,
  ) {
    this.claimants = claimantLoader(deps.directory);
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
    const entries = this.entries.of(organisation._id);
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

  // The handover agreed on a published entry, with the claimant as its
  // conversation shows them: what an agent needs to hand the item over. `null` when none.
  async pendingHandover(entry: RegisterEntryDocument) {
    if (entry.status !== "PUBLISHED" || !entry.listingId) return null;
    const handover = await this.deps.handovers.agreedOfListing(
      entry.organisationId,
      entry.listingId,
    );
    if (!handover) return null;
    const claimant = await this.claimants.load(handover.claimantId);
    return { handover, claimant };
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
    const entries = this.entries.of(organisation._id);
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
}
