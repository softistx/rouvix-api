import type { LogEvent, PlatformLog, Role } from "@softistx/alxia-operators";
import { ConflictError } from "@softistx/mongo";
import { ObjectId } from "mongodb";
import type { AppMongo } from "@/config/db";
import type { Now } from "@/shared/dates";
import { scoped } from "@/tenancy";
import {
  type InvitationMailService,
  isReservedSlug,
  lockedOrganisation,
  type MailLanguage,
  newInvitation,
  type OrganisationDocument,
  type OrganisationKind,
  type OrganisationPlan,
  organisationNotFound,
  slugReserved,
  slugTaken,
} from "../../organisations";
import { alreadySuspended, notSuspended } from "../platform.errors";

// The operator who acts: the log's actor and their role.
export interface Actor {
  actor: string;
  role: Role;
  accountId: string;
}

export interface NewOrganisation {
  name: string;
  kind: OrganisationKind;
  slug: string;
  city: string;
  countryCode: string;
  adminEmail: string;
}

export interface Quotas {
  maxMembers?: number | null | undefined;
  maxRegisterEntries?: number | null | undefined;
}

type Changes = Partial<
  Pick<OrganisationDocument, "suspendedAt" | "plan" | "quotas">
>;

// What operators change of the organisations. Each write and its line of the
// platform's log are one transaction: neither lands without the other.
export class PlatformChangesService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly log: Pick<PlatformLog, "prepare" | "record">,
    private readonly mail: Pick<InvitationMailService, "send">,
    private readonly now: Now,
  ) {}

  // Makes an organisation with no member, and invites its first
  // administrator by mail: the token reaches that address only.
  async create(by: Actor, input: NewOrganisation, language: MailLanguage) {
    const { adminEmail, ...fields } = input;
    if (isReservedSlug(fields.slug)) throw slugReserved(fields.slug);
    if (await this.mongo.db.organisations.findFirst({ slug: fields.slug })) {
      throw slugTaken(fields.slug);
    }
    const _id = new ObjectId();
    const email = adminEmail.trim().toLowerCase();
    const invitation = newInvitation(_id, this.now());
    await this.log.prepare();
    try {
      await lockedOrganisation(() =>
        this.mongo.transaction(async (tx) => {
          await tx.db.organisations.create({ _id, ...fields });
          await scoped(tx.db.members, _id).create({
            email,
            role: "ADMIN",
            status: "INVITED",
            invitedBy: by.accountId,
            tokenHash: invitation.tokenHash,
            expiresAt: invitation.expiresAt,
          });
          await this.log.record(this.event(by, "tenant.create", _id), {
            ...(tx.session && { session: tx.session }),
          });
        }),
      );
    } catch (error) {
      if (error instanceof ConflictError) throw slugTaken(fields.slug);
      throw error;
    }
    this.mail.send({
      to: email,
      organisation: fields.name,
      inviterId: null,
      role: "ADMIN",
      token: invitation.token,
      tokenHash: invitation.tokenHash,
      language,
    });
    return _id.toHexString();
  }

  suspend(by: Actor, id: string) {
    return this.change(by, id, "tenant.suspend", (organisation) => {
      if (organisation.suspendedAt) throw alreadySuspended();
      return { suspendedAt: this.now() };
    });
  }

  restore(by: Actor, id: string) {
    return this.change(by, id, "tenant.restore", (organisation) => {
      if (!organisation.suspendedAt) throw notSuspended();
      return { suspendedAt: null };
    });
  }

  setPlan(by: Actor, id: string, plan: OrganisationPlan) {
    return this.change(by, id, "tenant.plan", () => ({ plan }));
  }

  // Both quotas are replaced; one left out is no limit. Lowering one under
  // the usage deletes nothing: it refuses the next.
  setQuotas(by: Actor, id: string, quotas: Quotas) {
    return this.change(by, id, "tenant.quotas", () => ({
      quotas: {
        maxMembers: quotas.maxMembers ?? null,
        maxRegisterEntries: quotas.maxRegisterEntries ?? null,
      },
    }));
  }

  private event(
    by: Actor,
    action: LogEvent["action"],
    organisationId: ObjectId,
  ): LogEvent {
    const id = organisationId.toHexString();
    return {
      actor: by.actor,
      role: by.role,
      action,
      target: { type: "organisation", id },
      tenantId: id,
    };
  }

  // Reads the organisation in the transaction, so that of two changes at
  // once the second reads what the first wrote.
  private async change(
    by: Actor,
    id: string,
    action: LogEvent["action"],
    changes: (organisation: OrganisationDocument) => Changes,
  ) {
    if (!ObjectId.isValid(id)) throw organisationNotFound();
    await this.log.prepare();
    await lockedOrganisation(() =>
      this.mongo.transaction(async (tx) => {
        const organisation = await tx.db.organisations.findById(id);
        if (!organisation) throw organisationNotFound();
        await tx.db.organisations.update(organisation._id, {
          ...changes(organisation),
          updatedAt: this.now(),
        });
        await this.log.record(this.event(by, action, organisation._id), {
          ...(tx.session && { session: tx.session }),
        });
      }),
    );
  }
}
