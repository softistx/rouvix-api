import type { ReadDocumentOf } from "@softistx/mongo";
import type { ObjectId } from "mongodb";
import type { AppMongo } from "@/config/db";
import { isDuplicate } from "@/shared/duplicate-key";
import { toConnection } from "@/shared/pagination";
import { countryNotFound, locked, safePlaceNotFound } from "../config.errors";
import {
  distanceM,
  fromGeoJson,
  type GeoPoint,
  toGeoJson,
} from "../config.utils";
import type { SafePlaceKind, safePlaces } from "../models";
import type { CountriesService } from "./countries.service";

export type SafePlaceDocument = ReadDocumentOf<typeof safePlaces>;

// What a partner place copies of its organisation.
export interface PartnerOrganisation {
  _id: ObjectId;
  name: string;
  city: string;
  countryCode: string;
  location: { type: "Point"; coordinates: [number, number] };
  hours: string | null;
}

export interface SafePlaceInput {
  countryCode: string;
  city: string;
  name: string;
  kind: SafePlaceKind;
  location: GeoPoint;
  hours: string | null;
}

// The places an item can be handed over at: police stations (seeded) and,
// later, partner organisations. Global configuration, edited by the platform
// admin; an archived place is out of every read.
export class SafePlacesService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly countries: Pick<CountriesService, "active">,
  ) {}

  async list(
    filter: {
      countryCode?: string | null | undefined;
      city?: string | null | undefined;
    },
    page: { first: number; after: string | null | undefined },
  ) {
    const where = {
      ...(filter.countryCode && { countryCode: filter.countryCode }),
      ...(filter.city && { city: filter.city }),
    };
    const places = this.mongo.db.safePlaces;
    const [items, total] = await Promise.all([
      places.paginateByCursor({
        filter: where,
        limit: page.first,
        after: page.after ?? null,
        orderBy: "city",
        direction: "asc",
      }),
      places.count(where),
    ]);
    return toConnection(page.after, items, total);
  }

  // The places within `radiusM` of `point`, nearest first, each with its
  // distance in metres: MongoDB's 2dsphere index orders them.
  async near(
    point: GeoPoint,
    options: {
      radiusM: number;
      first: number;
      countryCode?: string | null | undefined;
      kind?: SafePlaceKind | undefined;
    },
  ) {
    const hidden = await this.unverifiedPartners();
    const found = await this.mongo.db.safePlaces.findMany({
      filter: {
        orgId: { $nin: hidden },
        ...(options.countryCode && { countryCode: options.countryCode }),
        ...(options.kind && { kind: options.kind }),
        location: {
          $nearSphere: {
            $geometry: toGeoJson(point),
            $maxDistance: options.radiusM,
          },
        },
      },
      limit: options.first,
    });
    return found.map((place) => ({
      place,
      distanceM: distanceM(point, fromGeoJson(place.location)),
    }));
  }

  // One place of the platform, or undefined (an archived place is out too, and
  // so is a partner place whose organisation is not verified).
  async find(id: ObjectId) {
    const place = await this.mongo.db.safePlaces.findById(id);
    if (place === undefined) return undefined;
    return (await this.unverifiedPartners()).some((orgId) =>
      orgId.equals(place.orgId ?? undefined),
    )
      ? undefined
      : place;
  }

  async create(input: SafePlaceInput) {
    await this.assertCountry(input.countryCode);
    return this.mongo.db.safePlaces.create(this.fieldsOf(input));
  }

  // Replaces the place's fields (stated whole). With `version`, someone else's
  // write first is the 409 `stale-version`.
  async update(id: ObjectId, input: SafePlaceInput, version?: number | null) {
    await this.assertCountry(input.countryCode);
    return locked(typeof version === "number", async () => {
      const found = await this.mongo.db.safePlaces.findById(id);
      if (!found) throw safePlaceNotFound();
      return this.mongo.db.safePlaces.update(id, {
        ...this.fieldsOf(input),
        ...(typeof version === "number" && { version }),
      });
    });
  }

  // Archives the place and answers its id.
  async remove(id: ObjectId) {
    if (!(await this.mongo.db.safePlaces.findById(id))) {
      throw safePlaceNotFound();
    }
    await this.mongo.db.safePlaces.delete(id);
    return id.toHexString();
  }

  // Makes the organisation a partner place, or brings its place up to date
  // (its name, town, point and hours): one place per organisation, the unique
  // index of `orgId` deciding two parallel flags.
  async syncPartner(org: PartnerOrganisation) {
    const fields = {
      countryCode: org.countryCode,
      city: org.city,
      name: org.name,
      kind: "PARTNER_ORG" as const,
      location: org.location,
      hours: org.hours,
      orgId: org._id,
    };
    const existing = await this.mongo.db.safePlaces.findFirst({
      orgId: org._id,
    });
    if (existing) return this.mongo.db.safePlaces.update(existing._id, fields);
    try {
      return await this.mongo.db.safePlaces.create(fields);
    } catch (error) {
      if (!isDuplicate(error)) throw error;
      const raced = await this.mongo.db.safePlaces.findFirst({
        orgId: org._id,
      });
      if (!raced) throw error;
      return this.mongo.db.safePlaces.update(raced._id, fields);
    }
  }

  // Takes the organisation's partner place away (nothing to do when it has
  // none): the place is derived from the organisation, so it is removed, not
  // archived, and the flag can come back.
  async dropPartner(orgId: ObjectId) {
    // Not through `scoped()`: `safePlaces` is global platform data with no
    // tenant field. `orgId` only links a partner place to its organisation (it
    // is not a tenant field), and the drop is the platform's own derivation of
    // the verified badge (moderation's grant, reject and revoke), never an
    // organisation reading or writing its own rows.
    await this.mongo.db.safePlaces.raw.deleteMany({ orgId });
  }

  // The organisations that still have a partner place but are not verified (a
  // rejection or a revocation whose drop failed): the place is derived from the
  // verified badge, so it reads as absent until the drop catches up.
  private async unverifiedPartners() {
    const ids = (await this.mongo.db.safePlaces.raw.distinct("orgId", {
      orgId: { $ne: null },
    })) as ObjectId[];
    if (ids.length === 0) return [];
    return (await this.mongo.db.organisations.raw.distinct("_id", {
      _id: { $in: ids },
      verificationStatus: { $ne: "VERIFIED" },
    })) as ObjectId[];
  }

  private async assertCountry(code: string) {
    if (!(await this.countries.active(code))) throw countryNotFound(code);
  }

  private fieldsOf(input: SafePlaceInput) {
    const { location, ...rest } = input;
    return { ...rest, location: toGeoJson(location) };
  }
}
