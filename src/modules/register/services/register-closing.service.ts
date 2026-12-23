import type { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import type { OrganisationDocument } from "@/modules/organisations";
import type { RegisterStatus, TransferTarget } from "../models";
import { invalidStatus, tooEarly } from "../register.errors";
import { destructionDue } from "../register.rules";
import type { RegisterDeps, RegisterEntryDocument } from "./register.types";
import type { RegisterEntries } from "./register-entries.service";
import type { RegisterMoves } from "./register-moves.service";

// What takes an item out of the register: passing it on (to the police or to
// the authority that issued it) and destroying it once the organisation's own
// delay has passed. Either closes its listing, if any.
export class RegisterClosing {
  constructor(
    private readonly entries: Pick<RegisterEntries, "get" | "current">,
    private readonly moves: RegisterMoves,
    private readonly deps: Pick<RegisterDeps, "listings" | "handovers" | "now">,
  ) {}

  // Passes the item on, to the police or to the authority that issued it; its
  // listing, if any, is closed.
  async transfer(
    viewer: Viewer,
    organisationId: ObjectId,
    id: string,
    to: TransferTarget,
  ) {
    const entry = await this.entries.get(organisationId, id);
    this.moves.assertFrom(entry, "transfer");
    await this.passOn(
      viewer,
      entry,
      "transfer",
      "TRANSFERRED",
      { transferredTo: to },
      to,
    );
    return this.entries.get(organisationId, id);
  }

  // Destroys the item once the organisation's own delay has passed since it
  // was received; its listing, if any, is closed.
  async destroy(
    viewer: Viewer,
    organisation: OrganisationDocument,
    id: string,
  ) {
    const entry = await this.entries.get(organisation._id, id);
    this.moves.assertFrom(entry, "destroy");
    const delay = organisation.destructionDelayDays;
    if (
      destructionDue(entry.receivedAt, delay).getTime() >
      this.deps.now().getTime()
    ) {
      throw tooEarly(delay);
    }
    await this.passOn(viewer, entry, "destroy", "DESTROYED", {});
    return this.entries.get(organisation._id, id);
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
    const changed = await this.moves.move(
      viewer,
      entry,
      operation,
      status,
      fields,
      detail,
    );
    if (!changed)
      throw invalidStatus((await this.entries.current(entry)).status);
    if (await this.hasOpenHandover(entry)) {
      await this.moves.undo(viewer, entry, status);
      await this.refuseOpenHandover(viewer, entry);
      throw invalidStatus((await this.entries.current(entry)).status);
    }
    await this.closeListing(viewer, entry);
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
      await this.moves.finish(
        viewer,
        await this.entries.current(entry),
        open.claimantId,
      );
    }
    throw invalidStatus((await this.entries.current(entry)).status);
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
}
