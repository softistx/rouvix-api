import { isObjectIdString } from "@softistx/mongo";
import type { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import type { HandoverDocument } from "@/modules/handovers";
import { noLocation, type OrganisationDocument } from "@/modules/organisations";
import {
  handoverNotFound,
  invalidStatus,
  publishLimit,
} from "../register.errors";
import { MAX_OPEN_UNVERIFIED } from "../register.rules";
import { listingContentOf } from "../register.utils";
import type {
  PublishInput,
  RegisterDeps,
  RegisterEntryDocument,
} from "./register.types";
import type { RegisterEntries } from "./register-entries.service";
import type { RegisterMoves } from "./register-moves.service";

// What puts an entry in front of the public and what ends it there: publishing
// it as a FOUND listing, and the handover that settles it. The listing is the
// listings module's; the register only declares and closes it through its port.
export class RegisterPublishing {
  constructor(
    private readonly entries: Pick<RegisterEntries, "of" | "get">,
    private readonly moves: RegisterMoves,
    private readonly deps: Pick<RegisterDeps, "listings" | "handovers">,
  ) {}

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
    const entry = await this.entries.get(organisation._id, id);
    this.moves.assertFrom(entry, "publish");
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
      // The entry's photos are its organisation's: any of its agents publishes
      // them. A key only `input` gives stays the viewer's own upload.
      { trustedKeys: entry.photoKeys },
    );
    await this.settlePublished(viewer, entry, organisation, listing._id, input);
    return this.entries.get(organisation._id, id);
  }

  // The check before declaring is soft under a race: recount once declared, and
  // the listing that tips the organisation over the cap is closed again. The
  // entry then moves in one conditional write; a loser of a race closes its
  // listing.
  private async settlePublished(
    viewer: Viewer,
    entry: RegisterEntryDocument,
    organisation: OrganisationDocument,
    listingId: ObjectId,
    input: PublishInput,
  ) {
    const close = () =>
      this.deps.listings.close(viewer, listingId.toHexString(), "OTHER");
    if (await this.overCap(organisation, ">")) {
      await close();
      throw publishLimit(MAX_OPEN_UNVERIFIED);
    }
    const changed = await this.moves.move(
      viewer,
      entry,
      "publish",
      "PUBLISHED",
      { listingId, ...(input.photoKeys && { photoKeys: input.photoKeys }) },
    );
    if (changed) return;
    await close();
    const current = await this.entries.get(
      organisation._id,
      entry._id.toHexString(),
    );
    throw invalidStatus(current.status);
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
    const entry = await this.entries.get(organisationId, id);
    this.moves.assertFrom(entry, "handOver");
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
    return this.moves.finish(viewer, entry, confirmed.claimantId);
  }

  // The handovers' port: a handover of the organisation's item was confirmed
  // (by `confirmHandover` or by `handOver`), so its published entry is marked.
  // The entry may have moved on meanwhile; nothing is thrown at the confirmer.
  async handedOver(viewer: Viewer, handover: HandoverDocument) {
    if (handover.orgId === null) return;
    const entry = await this.entries.of(handover.orgId).findFirst({
      listingId: handover.listingId,
    });
    if (entry === undefined || entry.status !== "PUBLISHED") return;
    await this.moves
      .finish(viewer, entry, handover.claimantId)
      .catch((error) =>
        console.error(
          `rouvix-api: register entry ${entry.number} hand over failed:`,
          error,
        ),
      );
  }
}
