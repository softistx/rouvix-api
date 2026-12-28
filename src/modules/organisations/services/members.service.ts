import type { ReadDocumentOf } from "@softistx/mongo";
import type { ObjectId } from "mongodb";
import type { Viewer } from "@/auth/access";
import type { AppMongo } from "@/config/db";
import type { Now } from "@/shared/dates";
import { toConnection } from "@/shared/pagination";
import { scoped } from "@/tenancy";
import type { MemberRole, members } from "../models";
import {
  alreadyMember,
  invitationInvalid,
  lastAdmin,
  locked,
  memberNotFound,
  organisationSuspended,
  quotaExceeded,
} from "../organisations.errors";
import type { OrganisationRelations } from "../organisations.janus";
import { holdsAdmin, mayTake } from "../organisations.rules";
import type { MailLanguage } from "../organisations.texts";
import {
  hashToken,
  newInvitation,
  organisationOfToken,
} from "../organisations.utils";
import type { InvitationMailService } from "./invitation-mail.service";

export type MemberDocument = ReadDocumentOf<typeof members>;

// The members of an organisation and the people invited to it, by e-mail. Every
// read and write goes through `scoped()`, so another organisation's member is
// found by nobody. Writes serialise on the organisation's document (touched
// first, in the transaction), so two at once cannot both leave it without an
// administrator. The janus relations follow the documents: taken away inside
// the transaction (a failure undoes the write), granted after the commit (a
// repeated call grants again).
export class MembersService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly relations: OrganisationRelations,
    private readonly now: Now,
    private readonly mail: Pick<InvitationMailService, "send">,
  ) {}

  private of(mongo: AppMongo, organisationId: ObjectId) {
    return scoped(mongo.db.members, organisationId);
  }

  private touch(tx: AppMongo, organisationId: ObjectId) {
    return tx.db.organisations.update(organisationId, {
      updatedAt: this.now(),
    });
  }

  async list(
    organisationId: ObjectId,
    page: { first: number; after: string | null | undefined },
  ) {
    const members = this.of(this.mongo, organisationId);
    const [items, total] = await Promise.all([
      members.paginateByCursor({
        limit: page.first,
        after: page.after ?? null,
        orderBy: "createdAt",
        direction: "asc",
      }),
      members.count({}),
    ]);
    return toConnection(page.after, items, total);
  }

  // Invites `email` with `role`, or sends a new invitation to an address already
  // invited (the former token stops working). The token is returned once; once
  // the write is committed it is also mailed to the address, in the background
  // and in `language`.
  async invite(
    viewer: Viewer,
    organisationId: ObjectId,
    input: { email: string; role: MemberRole; language: MailLanguage },
  ) {
    const email = input.email.trim().toLowerCase();
    const invited = await locked(() =>
      this.mongo.transaction(async (tx) => {
        const organisation = await this.touch(tx, organisationId);
        const members = this.of(tx, organisationId);
        const held = await members.findFirst({ email });
        if (held?.status === "ACTIVE") throw alreadyMember();
        await this.assertSeat(tx, organisation, held);
        const invitation = newInvitation(organisationId, this.now());
        const fields = {
          role: input.role,
          tokenHash: invitation.tokenHash,
          expiresAt: invitation.expiresAt,
        };
        const member = held
          ? await members.update(held._id, fields)
          : await members.create({
              email,
              status: "INVITED",
              invitedBy: viewer.id,
              ...fields,
            });
        return { member, invitation, organisation: organisation.name };
      }),
    );
    const { member, invitation } = invited;
    this.mail.send({
      to: email,
      organisation: invited.organisation,
      inviterId: viewer.id,
      role: input.role,
      token: invitation.token,
      tokenHash: invitation.tokenHash,
      language: input.language,
    });
    return { member, token: invitation.token };
  }

  // The viewer takes the invitation `token` names: it must be live, and its
  // e-mail the viewer's own, proved (or its legacy phone the one janus proved
  // for them). Repeating it is harmless.
  async accept(viewer: Viewer, token: string) {
    const organisationId = organisationOfToken(token);
    if (organisationId === null) throw invitationInvalid();
    const organisation =
      await this.mongo.db.organisations.findById(organisationId);
    if (!organisation) throw invitationInvalid();
    const member = await locked(() =>
      this.mongo.transaction(async (tx) => {
        const members = this.of(tx, organisationId);
        const invited = await members.findFirst({
          tokenHash: hashToken(token),
        });
        if (
          !invited ||
          !mayTake(invited, viewer) ||
          (invited.accountId !== null && invited.accountId !== viewer.id) ||
          (invited.status === "INVITED" &&
            (invited.expiresAt === null || invited.expiresAt < this.now()))
        ) {
          throw invitationInvalid();
        }
        const current = await tx.db.organisations.findById(organisationId);
        if (current?.suspendedAt) throw organisationSuspended();
        if (invited.status === "ACTIVE") return invited;
        // One active row per account: a second invitation (another address of
        // the same account) never makes a duplicate member.
        if (
          await members.findFirst({ accountId: viewer.id, status: "ACTIVE" })
        ) {
          throw invitationInvalid();
        }
        // The touch is what a suspension committing meanwhile conflicts with.
        const touched = await this.touch(tx, organisationId);
        if (touched.suspendedAt) throw organisationSuspended();
        return members.update(invited._id, {
          accountId: viewer.id,
          status: "ACTIVE",
        });
      }),
    );
    await this.relations.hold(organisationId, viewer.id, member.role);
    return { organisation, member };
  }

  // Gives `memberId` a role. An administrator cannot be demoted when they are
  // the last one. The relation is re-granted on every call, so a repeated one
  // repairs a grant that failed.
  async setRole(organisationId: ObjectId, memberId: string, role: MemberRole) {
    const member = await locked(() =>
      this.mongo.transaction(async (tx) => {
        await this.touch(tx, organisationId);
        const members = this.of(tx, organisationId);
        const found = await members.findById(memberId);
        if (!found) throw memberNotFound();
        if (found.role === "ADMIN" && role === "AGENT") {
          await this.assertAnotherAdmin(tx, organisationId, found);
          if (found.accountId !== null && found.status === "ACTIVE") {
            await this.relations.release(
              organisationId,
              found.accountId,
              "ADMIN",
            );
          }
        }
        return found.role === role
          ? found
          : members.update(found._id, { role });
      }),
    );
    if (member.accountId !== null && member.status === "ACTIVE") {
      await this.relations.hold(organisationId, member.accountId, member.role);
    }
    return member;
  }

  // Removes `memberId` (an archive: the document stays, out of every read),
  // or withdraws an invitation. The last administrator cannot be removed.
  remove(organisationId: ObjectId, memberId: string) {
    return locked(() =>
      this.mongo.transaction(async (tx) => {
        await this.touch(tx, organisationId);
        const members = this.of(tx, organisationId);
        const found = await members.findById(memberId);
        if (!found) throw memberNotFound();
        await this.assertAnotherAdmin(tx, organisationId, found);
        if (found.accountId !== null) {
          await this.relations.release(
            organisationId,
            found.accountId,
            found.role,
          );
        }
        await members.delete(found._id);
        return found._id.toHexString();
      }),
    );
  }

  // Refuses an invitation past the members quota, which counts the members and
  // the live invitations. An invitation that is still live holds its place
  // already.
  private async assertSeat(
    tx: AppMongo,
    organisation: { _id: ObjectId; quotas?: { maxMembers: number | null } },
    held: MemberDocument | undefined,
  ) {
    const max = organisation.quotas?.maxMembers ?? null;
    if (max === null) return;
    const now = this.now();
    if (held?.expiresAt && held.expiresAt >= now) return;
    const taken = await this.of(tx, organisation._id).count({
      $or: [
        { status: "ACTIVE" },
        { status: "INVITED", expiresAt: { $gte: now } },
      ],
    });
    if (taken >= max) throw quotaExceeded(max);
  }

  // Refuses when `member` is the organisation's only active administrator.
  private async assertAnotherAdmin(
    tx: AppMongo,
    organisationId: ObjectId,
    member: MemberDocument,
  ) {
    if (!holdsAdmin(member)) return;
    const others = await this.of(tx, organisationId).count({
      role: "ADMIN",
      status: "ACTIVE",
      _id: { $ne: member._id },
    });
    if (others === 0) throw lastAdmin();
  }
}
