import type { ReadDocumentOf } from "@softistx/mongo";
import { isObjectIdString } from "@softistx/mongo";
import type { Viewer } from "@/auth/access";
import type { AppMongo } from "@/config/db";
import { toGeoJson } from "@/modules/config";
import { holderKeyOf } from "@/modules/listings";
import { invalidInput } from "@/shared/errors";
import { last4Key } from "@/shared/last4";
import type { IdVault } from "@/vault";
import { alertLimit, alertNotFound } from "../alerts.errors";
import { type AlertInput, alertIssues, MAX_ALERTS } from "../alerts.rules";
import { filterOf } from "../alerts.utils";
import type { savedAlerts } from "../models";

export type AlertDocument = ReadDocumentOf<typeof savedAlerts>;

interface AlertPlaceInput {
  point: { latitude: number; longitude: number };
  radiusM: number;
}

export interface CreateAlertInput extends AlertInput {
  place?: AlertPlaceInput | null | undefined;
}

export type UpdateAlertInput = Omit<CreateAlertInput, "kind">;

// The account's saved alerts (spec §5.8), up to ten. A document alert is
// stored as hashes (the holder's name, the number's last four characters) and
// the last four sealed: the text a person typed is never kept.
export class AlertsService {
  constructor(
    private readonly mongo: AppMongo,
    private readonly vault: IdVault,
  ) {}

  list(ownerId: string) {
    return this.mongo.db.savedAlerts.findMany({
      filter: { ownerId },
      limit: MAX_ALERTS,
      sort: { createdAt: -1 },
    });
  }

  async create(viewer: Viewer, input: CreateAlertInput) {
    const issues = alertIssues(input);
    if (issues.length > 0) throw invalidInput(issues);
    const { savedAlerts } = this.mongo.as(viewer.id).db;
    const country = viewer.countryCode;
    const created = await savedAlerts.create({
      ownerId: viewer.id,
      kind: input.kind,
      countryCode: country,
      ...this.contentOf(input),
      holderHash: null,
      last4Hash: null,
      last4Sealed: null,
      ...this.keyedOf(input.kind, country, input),
    });
    // Counted after the write: two creations racing past the check leave one
    // too many, and the later one is taken back.
    if ((await savedAlerts.count({ ownerId: viewer.id })) > MAX_ALERTS) {
      await savedAlerts.delete(created._id);
      throw alertLimit(MAX_ALERTS);
    }
    return created;
  }

  // Replaces the content of the account's own alert, its kind and country
  // kept: a name or an ending left out stays as hashed, `null` drops it. The
  // alert keeps its id, so a listing it already told of stays told.
  async update(viewer: Viewer, id: string, input: UpdateAlertInput) {
    const alert = await this.own(viewer, id);
    const { kind, countryCode } = alert;
    const resulting = { ...input, kind };
    const issues = alertIssues(resulting, {
      holderName: input.holderName === undefined && alert.holderHash !== null,
      idNumberLast4:
        input.idNumberLast4 === undefined && alert.last4Hash !== null,
    });
    if (issues.length > 0) throw invalidInput(issues);
    return this.mongo.as(viewer.id).db.savedAlerts.update(alert._id, {
      ...this.contentOf(resulting),
      ...this.keyedOf(kind, countryCode, input),
    });
  }

  // Archives the account's own alert and answers its id.
  async remove(viewer: Viewer, id: string) {
    const alert = await this.own(viewer, id);
    await this.mongo.as(viewer.id).db.savedAlerts.delete(alert._id);
    return id;
  }

  private async own(viewer: Viewer, id: string) {
    const alert = isObjectIdString(id)
      ? await this.mongo.db.savedAlerts.findById(id)
      : undefined;
    if (alert === undefined || alert.ownerId !== viewer.id) {
      throw alertNotFound();
    }
    return alert;
  }

  // What is stored as given: the fields of the alert's kind only.
  private contentOf(input: CreateAlertInput) {
    const isDocument = input.kind === "MY_DOCUMENT";
    return {
      filter: isDocument ? null : filterOf(input.filter ?? {}),
      documentType: isDocument ? (input.documentType ?? null) : null,
      place:
        isDocument && input.place
          ? {
              point: toGeoJson(input.place.point),
              radiusM: input.place.radiusM,
            }
          : null,
    };
  }

  // A document alert's name and ending, keyed by the alert's country. A field
  // left out is absent from the answer, so an update leaves it as stored.
  private keyedOf(
    kind: AlertInput["kind"],
    country: string,
    { holderName, idNumberLast4 }: UpdateAlertInput,
  ) {
    if (kind !== "MY_DOCUMENT") return {};
    const holder = holderName ? holderKeyOf(holderName) : null;
    const last4 = idNumberLast4 ? last4Key(idNumberLast4) : null;
    return {
      ...(holderName !== undefined && {
        holderHash:
          holder === null
            ? null
            : this.vault.fieldHash("holder", country, holder),
      }),
      ...(idNumberLast4 !== undefined && {
        last4Hash:
          last4 === null ? null : this.vault.fieldHash("last4", country, last4),
        last4Sealed: last4 === null ? null : this.vault.seal(last4),
      }),
    };
  }
}
