import { ConflictError, type ReadDocumentOf } from "@softistx/mongo";
import { ObjectId } from "mongodb";
import { subjectOf, type Viewer } from "@/auth/access";
import type { Auth } from "@/auth/auth";
import type { AppMongo } from "@/config/db";
import type { SafePlacesService } from "@/modules/config";
import type { Now } from "@/shared/dates";
import { isDuplicate } from "@/shared/duplicate-key";
import { invalidInput } from "@/shared/errors";
import { retryWriteConflicts } from "@/shared/locked";
import { scoped } from "@/tenancy";
import type { OrganisationKind, organisations } from "../models";
import {
  alreadyVerified,
  locked,
  lockedOn,
  logoAndIcon,
  logoNotFound,
  noLocation,
  notVerified,
  organisationNotFound,
  slugReserved,
  slugTaken,
  staleVersion,
  verificationPending,
} from "../organisations.errors";
import type { OrganisationRelations } from "../organisations.janus";
import { DOCUMENT_KIND } from "../organisations.media";
import {
  documentIssues,
  isReservedSlug,
  profileIssues,
} from "../organisations.rules";
import { type ProfileInput, profileChanges } from "../organisations.utils";
import type { OrganisationLogos } from "./organisation-logos.service";

export type OrganisationDocument = ReadDocumentOf<typeof organisations>;

// What the service reads of the rest of the app: the partner places a safe
// organisation is listed in, the upload rows the documents are checked against.
export interface OrganisationsDeps {
  safePlaces: Pick<SafePlacesService, "syncPartner" | "dropPartner">;
  uploads: {
    upload(
      key: string,
    ): Promise<{ accountId: string; kind: string } | undefined>;
  };
  // The documents the registers already carry: none of them is sent with a
  // verification request.
  deposits: {
    documentKeysCarried(keys: readonly string[]): Promise<ReadonlySet<string>>;
  };
  // Which upload may become the organisation's logo, and the removal of the
  // one it wore.
  logos: Pick<OrganisationLogos, "attachable" | "drop">;
  now: Now;
}

export interface CreateOrganisationInput {
  name: string;
  kind: OrganisationKind;
  slug: string;
  city: string;
}

// The organisations themselves: the tenants, so the one collection read
// without an organisation scope. An account makes its own: it becomes its
// first administrator.
export class OrganisationsService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly auth: Pick<Auth, "permissions">,
    private readonly relations: OrganisationRelations,
    private readonly deps: OrganisationsDeps,
  ) {}

  // The ids of the organisations the viewer works in (an administrator
  // included), for the conversations an organisation's agents share.
  async idsOf(viewer: Viewer) {
    const ids = await this.ids(subjectOf(viewer), "work");
    return ids.map((id) => new ObjectId(id));
  }

  // What a person on the other side of a conversation sees of an organisation:
  // its name and whether it wears the badge; undefined when it is gone.
  async publicOf(id: ObjectId) {
    const found = await this.mongo.db.organisations.findById(id);
    return found && { name: found.name, verified: found.verifiedAt !== null };
  }

  // The page anybody reads: the organisation `slug` names, or the 404 an
  // unknown slug gets from every other read of an organisation.
  async publicBySlug(slug: string) {
    const found = await this.bySlug(slug);
    if (found === undefined) throw organisationNotFound();
    return found;
  }

  // The locked write of `update`, with the logo the organisation wore before.
  private async writeProfile(
    viewer: Viewer,
    organisationId: ObjectId,
    input: ProfileInput,
    version: number,
  ) {
    const { logoKey } = input;
    let worn: string | null | undefined;
    const updated = await lockedOn(async () => {
      const found = await this.mongo.db.organisations.findById(organisationId);
      if (found === undefined) throw organisationNotFound();
      if (input.location === null && found.isSafePlace) throw noLocation();
      if (
        typeof logoKey === "string" &&
        logoKey !== found.logoKey &&
        !(await this.deps.logos.attachable(viewer, logoKey))
      ) {
        throw logoNotFound();
      }
      worn = found.logoKey;
      const updated = await this.mongo
        .as(viewer.id)
        .db.organisations.update(organisationId, {
          ...profileChanges(input),
          version,
        })
        // One upload attached to two organisations at once: the unique index
        // stops the second.
        .catch((error: unknown) => {
          throw isDuplicate(error) ? logoNotFound() : error;
        });
      if (updated.isSafePlace) await this.syncPartner(updated);
      return updated;
    });
    return { updated, worn };
  }

  // Changes the profile the administrator states, under the `version` they
  // read: a lost version is the 409 `stale-version` at once. A safe place keeps
  // its partner place in step, and cannot lose its point. A logo it stops
  // wearing is removed once the write is in.
  async update(
    viewer: Viewer,
    organisationId: ObjectId,
    input: ProfileInput,
    version: number,
  ) {
    const issues = profileIssues({ ...input });
    if (issues.length > 0) throw invalidInput(issues);
    const { logoKey, iconName } = input;
    if (typeof logoKey === "string" && typeof iconName === "string") {
      throw logoAndIcon();
    }
    const { updated, worn } = await this.writeProfile(
      viewer,
      organisationId,
      input,
      version,
    );
    if (typeof worn === "string" && worn !== updated.logoKey) {
      await this.deps.logos.drop(worn);
    }
    return updated;
  }

  // Asks the platform for the badge: the documents (one to five private
  // uploads of the requester's own) go on the organisation, whose status moves
  // from NONE or REJECTED to REQUESTED in one conditional write, so two
  // parallel requests leave one winner and one `verification-pending`. The
  // moderators' decision is the moderation slice's.
  async requestVerification(
    viewer: Viewer,
    organisation: OrganisationDocument,
    keys: string[],
  ) {
    if (organisation.verifiedAt !== null) throw alreadyVerified();
    if (organisation.verificationStatus === "REQUESTED") {
      throw verificationPending();
    }
    const issues = documentIssues(keys, await this.ownDocuments(viewer, keys));
    if (issues.length > 0) throw invalidInput(issues);
    const now = this.deps.now();
    // A key two requests attach at once is stopped by the unique index of the
    // keys: the loser answers like a key already in use.
    const { modifiedCount } = await this.mongo.db.organisations.raw
      .updateOne(
        {
          _id: organisation._id,
          verificationStatus: { $nin: ["REQUESTED", "VERIFIED"] },
          verifiedAt: null,
        },
        {
          $set: {
            verificationStatus: "REQUESTED",
            verificationRequestedAt: now,
            verificationDocuments: keys.map((key) => ({ key })),
            updatedAt: now,
            updatedBy: viewer.id,
          },
          $inc: { version: 1 },
        },
      )
      .catch((error) => {
        if (!isDuplicate(error)) throw error;
        throw invalidInput(documentIssues(keys, new Set()));
      });
    if (modifiedCount === 0) throw await this.requestRefusal(organisation._id);
    return this.mongo.db.organisations.getById(organisation._id);
  }

  // Flags the organisation as a safe place, or takes the flag off. Only a
  // verified organisation with an address and a point may carry it: its
  // partner place is made (or removed) with the flag.
  // A rejected or revoked verification drops the partner place itself
  // (`OrganisationVerification`).
  async setSafePlace(viewer: Viewer, organisationId: ObjectId, safe: boolean) {
    return locked(async () => {
      const found = await this.mongo.db.organisations.findById(organisationId);
      if (found === undefined) throw organisationNotFound();
      if (safe && found.verifiedAt === null) throw notVerified();
      if (safe && (found.location === null || found.address === null)) {
        throw noLocation();
      }
      const updated = await this.mongo
        .as(viewer.id)
        .db.organisations.update(organisationId, {
          isSafePlace: safe,
          version: found.version,
        });
      if (safe) await this.syncPartner(updated);
      else await this.deps.safePlaces.dropPartner(organisationId);
      return updated;
    });
  }

  // The keys among `keys` some organisation's verification request carries.
  async documentKeysOnRequests(keys: readonly string[]) {
    if (keys.length === 0) return new Set<string>();
    const taken = await this.mongo.db.organisations.findMany({
      filter: { "verificationDocuments.key": { $in: [...keys] } },
    });
    return new Set(
      taken.flatMap((one) => one.verificationDocuments.map((d) => d.key)),
    );
  }

  // The keys among `keys` the viewer uploaded to the documents kind, that no
  // verification request and no register entry carries yet.
  private async ownDocuments(viewer: Viewer, keys: readonly string[]) {
    const rows = await Promise.all(
      keys.map(
        async (key) => [key, await this.deps.uploads.upload(key)] as const,
      ),
    );
    const mine = rows
      .filter(
        ([, row]) => row?.accountId === viewer.id && row.kind === DOCUMENT_KIND,
      )
      .map(([key]) => key);
    const [requested, deposited] = await Promise.all([
      this.documentKeysOnRequests(mine),
      this.deps.deposits.documentKeysCarried(mine),
    ]);
    return new Set(
      mine.filter((key) => !requested.has(key) && !deposited.has(key)),
    );
  }

  // Why a conditional request wrote nothing: someone requested first, or the
  // badge was granted meanwhile.
  private async requestRefusal(id: ObjectId) {
    const now = await this.mongo.db.organisations.findById(id);
    if (now === undefined) return organisationNotFound();
    return now.verifiedAt === null ? verificationPending() : alreadyVerified();
  }

  private syncPartner(organisation: OrganisationDocument) {
    const { location } = organisation;
    if (location === null) return Promise.resolve();
    return this.deps.safePlaces.syncPartner({
      _id: organisation._id,
      name: organisation.name,
      city: organisation.city,
      countryCode: organisation.countryCode,
      location,
      hours: organisation.hours,
    });
  }

  // The organisation `id` names, or undefined when it is gone.
  find(id: ObjectId) {
    return this.mongo.db.organisations.findById(id);
  }

  // The slug of the organisation `id` names, or null when it is gone.
  async slugOf(id: ObjectId) {
    return (await this.mongo.db.organisations.findById(id))?.slug ?? null;
  }

  bySlug(slug: string) {
    return this.mongo.db.organisations.findFirst({ slug });
  }

  // The organisation, its slug checked first (a taken one grants nothing),
  // its first administrator's relation granted next, the documents written in
  // one transaction last; whatever fails after the grant undoes it.
  async create(viewer: Viewer, input: CreateOrganisationInput) {
    if (isReservedSlug(input.slug)) throw slugReserved(input.slug);
    if (await this.bySlug(input.slug)) throw slugTaken(input.slug);
    const _id = new ObjectId();
    await this.relations.hold(_id, viewer.id, "ADMIN");
    try {
      return await retryWriteConflicts(
        () => this.write(viewer, _id, input),
        staleVersion,
      );
    } catch (error) {
      await this.relations.release(_id, viewer.id, "ADMIN");
      if (error instanceof ConflictError) throw slugTaken(input.slug);
      throw error;
    }
  }

  private write(viewer: Viewer, _id: ObjectId, input: CreateOrganisationInput) {
    return this.mongo.transaction(async (tx) => {
      const organisation = await tx.db.organisations.create({
        _id,
        ...input,
        countryCode: viewer.countryCode,
      });
      await scoped(tx.db.members, _id).create({
        email: viewer.email.toLowerCase(),
        accountId: viewer.id,
        role: "ADMIN",
        status: "ACTIVE",
        invitedBy: viewer.id,
      });
      return organisation;
    });
  }

  // Every active organisation's id and destruction delay, in pages: what the
  // retention sweep of the register walks, one organisation at a time.
  async destructionDelays(page: { after: ObjectId | null; limit: number }) {
    const found = await this.mongo.db.organisations.findMany({
      filter: {
        // A suspended organisation is read-only: nothing is proposed for it.
        // `null` matches a document without the field.
        suspendedAt: null,
        ...(page.after === null ? {} : { _id: { $gt: page.after } }),
      },
      sort: { _id: 1 },
      limit: page.limit,
    });
    return found.map(({ _id, destructionDelayDays }) => ({
      _id,
      destructionDelayDays,
    }));
  }

  // The organisations the viewer works in, each with their role: janus's
  // `work` permission lists them (an admin included), `manage` tells the
  // administrators. Pages of 100 ids, so the cost is a few reads.
  async ofViewer(viewer: Viewer) {
    const subject = { type: viewer.type, id: viewer.id } as const;
    const [working, managing] = await Promise.all([
      this.ids(subject, "work"),
      this.ids(subject, "manage"),
    ]);
    if (working.length === 0) return [];
    const found = await this.mongo.db.organisations.findMany({
      filter: { _id: { $in: working.map((id) => new ObjectId(id)) } },
      sort: { name: 1 },
    });
    return found.map((organisation) => ({
      organisation,
      role: managing.includes(organisation._id.toHexString())
        ? ("ADMIN" as const)
        : ("AGENT" as const),
    }));
  }

  private async ids(
    subject: { type: "user"; id: string },
    permission: "work" | "manage",
  ) {
    const ids: string[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page: { items: readonly string[]; nextCursor: string | null } =
        await this.auth.permissions.list(subject, permission, "organisation", {
          limit: 100,
          ...(cursor !== undefined && { after: cursor }),
        });
      ids.push(...page.items);
      if (page.nextCursor === null) return ids;
      cursor = page.nextCursor;
    }
  }
}
