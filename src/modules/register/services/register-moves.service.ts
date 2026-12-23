import type { Viewer } from "@/auth/access";
import type { RegisterStatus } from "../models";
import { invalidStatus } from "../register.errors";
import { FROM } from "../register.rules";
import { eventOf } from "../register.utils";
import type { RegisterDeps, RegisterEntryDocument } from "./register.types";
import type { RegisterEntries } from "./register-entries.service";

// The status changes of a register entry. Each one is a single conditional
// write on the status it leaves, so two agents acting at once leave one winner
// and one `invalid-status`.
export class RegisterMoves {
  constructor(
    private readonly entries: Pick<RegisterEntries, "writer" | "current">,
    private readonly deps: Pick<RegisterDeps, "now">,
  ) {}

  assertFrom(entry: RegisterEntryDocument, operation: keyof typeof FROM) {
    if (!FROM[operation].includes(entry.status)) {
      throw invalidStatus(entry.status);
    }
  }

  // The one conditional write of a status change: the entry must still be in a
  // status the operation starts from (and at the version read, which keeps the
  // history it appends to whole). Nothing written is `false`.
  async move(
    viewer: Viewer,
    entry: RegisterEntryDocument,
    operation: keyof typeof FROM,
    status: RegisterStatus,
    fields: Record<string, unknown>,
    detail: string | null = null,
  ) {
    const type = status === "STORED" ? "RECEIVED" : status;
    const changed = await this.entries
      .writer(viewer, entry.organisationId)
      .updateMany(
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
  async undo(
    viewer: Viewer,
    entry: RegisterEntryDocument,
    from: RegisterStatus,
  ) {
    await this.entries.writer(viewer, entry.organisationId).updateMany(
      { _id: entry._id, status: from },
      {
        $set: { status: "PUBLISHED", transferredTo: null },
        $pop: { events: 1 },
      },
    );
  }

  // The entry handed over to `claimantId`: one conditional write; an entry
  // already handed over (the port got there first) is the answer.
  async finish(
    viewer: Viewer,
    entry: RegisterEntryDocument,
    claimantId: string,
  ) {
    const changed = await this.move(viewer, entry, "handOver", "HANDED_OVER", {
      handedOverTo: claimantId,
    });
    const current = await this.entries.current(entry);
    if (!changed && current.status !== "HANDED_OVER") {
      throw invalidStatus(current.status);
    }
    return current;
  }
}
