import type { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import type { AppMongo } from "@/config/db";
import type { HandoverDocument } from "@/modules/handovers";
import type { OrganisationDocument } from "@/modules/organisations";
import type { TransferTarget } from "../models";
import type { EntryFilter } from "../register.search";
import type {
  EditInput,
  IntakeInput,
  PublishInput,
  RegisterDeps,
  RegisterEntryDocument,
} from "./register.types";
import { RegisterClosing } from "./register-closing.service";
import { RegisterEntries } from "./register-entries.service";
import { RegisterMoves } from "./register-moves.service";
import { RegisterPublishing } from "./register-publishing.service";
import { RegisterQueues } from "./register-queues.service";

export type {
  EditInput,
  IntakeInput,
  PublishInput,
  RegisterDeps,
  RegisterEntryDocument,
} from "./register.types";

// The register of an organisation (spec §5.12): the items it received, each
// numbered in order, with its history. The one door the resolvers and the
// handovers' port use; the work is in five parts by what they do: the entries
// (`RegisterEntries`: read, intake, edit), what the agents look through
// (`RegisterQueues`), the status changes (`RegisterMoves`), publishing and
// handing over (`RegisterPublishing`) and passing an item on
// (`RegisterClosing`). Every read and write goes through `scoped()`, so another
// organisation's entry is found by nobody. A status change is one conditional
// write on the status it leaves, so two agents acting at once leave one winner
// and one `invalid-status`. Who may use it is the resolver's guard (an agent of
// the organisation).
export class RegisterService {
  private readonly entries: RegisterEntries;
  private readonly lookup: RegisterQueues;
  private readonly publishing: RegisterPublishing;
  private readonly closing: RegisterClosing;

  constructor(mongo: AppMongo, deps: RegisterDeps) {
    this.entries = new RegisterEntries(mongo, deps);
    const moves = new RegisterMoves(this.entries, deps);
    this.lookup = new RegisterQueues(this.entries, deps);
    this.publishing = new RegisterPublishing(this.entries, moves, deps);
    this.closing = new RegisterClosing(this.entries, moves, deps);
  }

  list(
    organisation: OrganisationDocument,
    page: { first: number; after: string | null | undefined },
    asked: EntryFilter = {},
  ) {
    return this.lookup.list(organisation, page, asked);
  }

  pendingHandover(entry: RegisterEntryDocument) {
    return this.lookup.pendingHandover(entry);
  }

  queues(organisation: OrganisationDocument) {
    return this.lookup.queues(organisation);
  }

  get(organisationId: ObjectId, id: string) {
    return this.entries.get(organisationId, id);
  }

  intake(viewer: Viewer, organisationId: ObjectId, input: IntakeInput) {
    return this.entries.intake(viewer, organisationId, input);
  }

  edit(
    viewer: Viewer,
    organisationId: ObjectId,
    id: string,
    input: EditInput,
    version: number,
  ) {
    return this.entries.edit(viewer, organisationId, id, input, version);
  }

  publish(
    viewer: Viewer,
    organisation: OrganisationDocument,
    id: string,
    input: PublishInput,
  ) {
    return this.publishing.publish(viewer, organisation, id, input);
  }

  handOver(
    viewer: Viewer,
    organisationId: ObjectId,
    id: string,
    handoverId: string,
    code: string,
  ) {
    return this.publishing.handOver(
      viewer,
      organisationId,
      id,
      handoverId,
      code,
    );
  }

  // The handovers' port: a confirmed handover of the organisation's item marks
  // its published entry.
  handedOver(viewer: Viewer, handover: HandoverDocument) {
    return this.publishing.handedOver(viewer, handover);
  }

  transfer(
    viewer: Viewer,
    organisationId: ObjectId,
    id: string,
    to: TransferTarget,
  ) {
    return this.closing.transfer(viewer, organisationId, id, to);
  }

  destroy(viewer: Viewer, organisation: OrganisationDocument, id: string) {
    return this.closing.destroy(viewer, organisation, id);
  }
}
