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

export interface CreateAlertInput extends AlertInput {
  place?:
    | {
        point: { latitude: number; longitude: number };
        radiusM: number;
      }
    | null
    | undefined;
}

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
    const holder = input.holderName ? holderKeyOf(input.holderName) : null;
    const last4 = input.idNumberLast4 ? last4Key(input.idNumberLast4) : null;
    const isDocument = input.kind === "MY_DOCUMENT";
    const created = await savedAlerts.create({
      ownerId: viewer.id,
      kind: input.kind,
      countryCode: country,
      filter: isDocument ? null : filterOf(input.filter ?? {}),
      documentType: isDocument ? (input.documentType ?? null) : null,
      holderHash:
        holder === null
          ? null
          : this.vault.fieldHash("holder", country, holder),
      last4Hash:
        last4 === null ? null : this.vault.fieldHash("last4", country, last4),
      last4Sealed: last4 === null ? null : this.vault.seal(last4),
      place:
        isDocument && input.place
          ? {
              point: toGeoJson(input.place.point),
              radiusM: input.place.radiusM,
            }
          : null,
    });
    // Counted after the write: two creations racing past the check leave one
    // too many, and the later one is taken back.
    if ((await savedAlerts.count({ ownerId: viewer.id })) > MAX_ALERTS) {
      await savedAlerts.delete(created._id);
      throw alertLimit(MAX_ALERTS);
    }
    return created;
  }

  // Archives the account's own alert and answers its id.
  async remove(viewer: Viewer, id: string) {
    const alert = isObjectIdString(id)
      ? await this.mongo.db.savedAlerts.findById(id)
      : undefined;
    if (alert === undefined || alert.ownerId !== viewer.id) {
      throw alertNotFound();
    }
    await this.mongo.as(viewer.id).db.savedAlerts.delete(alert._id);
    return id;
  }
}
