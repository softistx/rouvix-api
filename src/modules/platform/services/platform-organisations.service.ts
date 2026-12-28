import { ObjectId } from "mongodb";
import type { AppMongo } from "@/config/db";
import { toConnection } from "@/shared/pagination";
import { scoped } from "@/tenancy";
import {
  type OrganisationDocument,
  organisationNotFound,
} from "../../organisations";
import { type OrganisationFilter, organisationFilter } from "../platform.rules";

// What the console reads of the organisations: their identification, state,
// plan, quotas and two counts. Nothing else of an organisation leaves through
// here (platform.graphqls).
export class PlatformOrganisationsService {
  constructor(private readonly mongo: AppMongo) {}

  async list(
    filter: OrganisationFilter,
    page: { first: number; after: string | null | undefined },
  ) {
    const where = organisationFilter(filter);
    const [found, total] = await Promise.all([
      this.mongo.db.organisations.paginateByCursor({
        filter: where,
        limit: page.first,
        after: page.after ?? null,
        orderBy: "createdAt",
        direction: "desc",
      }),
      this.mongo.db.organisations.count(where),
    ]);
    const items = await Promise.all(found.items.map((one) => this.view(one)));
    return toConnection(page.after, { ...found, items }, total);
  }

  async find(id: string) {
    const organisation = ObjectId.isValid(id)
      ? await this.mongo.db.organisations.findById(id)
      : null;
    if (!organisation) throw organisationNotFound();
    return this.view(organisation);
  }

  // The names behind the log's lines.
  async refs(ids: readonly string[]) {
    const wanted = ids.filter((id) => ObjectId.isValid(id));
    const found = await this.mongo.db.organisations.findMany({
      filter: { _id: { $in: wanted.map((id) => new ObjectId(id)) } },
    });
    return new Map(
      found.map(({ _id, slug, name }) => [
        _id.toHexString(),
        { id: _id.toHexString(), slug, name },
      ]),
    );
  }

  private async view(organisation: OrganisationDocument) {
    const [memberCount, registerEntryCount] = await Promise.all([
      scoped(this.mongo.db.members, organisation._id).count({
        status: "ACTIVE",
      }),
      scoped(this.mongo.db.registerEntries, organisation._id).count({
        status: { $ne: "DESTROYED" },
      }),
    ]);
    const suspendedAt = organisation.suspendedAt ?? null;
    return {
      id: organisation._id.toHexString(),
      slug: organisation.slug,
      name: organisation.name,
      kind: organisation.kind,
      city: organisation.city,
      countryCode: organisation.countryCode,
      verificationStatus: organisation.verificationStatus,
      status: suspendedAt ? ("SUSPENDED" as const) : ("ACTIVE" as const),
      suspendedAt,
      plan: organisation.plan ?? "FREE",
      quotas: organisation.quotas ?? {
        maxMembers: null,
        maxRegisterEntries: null,
      },
      memberCount,
      registerEntryCount,
      createdAt: organisation.createdAt,
    };
  }
}

export type PlatformOrganisationView = Awaited<
  ReturnType<PlatformOrganisationsService["find"]>
>;
