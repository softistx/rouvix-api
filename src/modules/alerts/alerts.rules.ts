import { distanceM, fromGeoJson, type GeoPoint } from "@/modules/config";
import { holderKeyOf } from "@/modules/listings";
import { filterIssues, type SearchFilter } from "@/modules/search";
import type { FieldIssue } from "@/shared/errors";
import { last4Key } from "@/shared/last4";

// How many saved alerts an account holds (spec §5.8).
export const MAX_ALERTS = 10;

export interface AlertInput {
  kind: "SEARCH" | "MY_DOCUMENT";
  filter?: SearchFilter | null | undefined;
  documentType?: string | null | undefined;
  holderName?: string | null | undefined;
  idNumberLast4?: string | null | undefined;
}

const narrows = (filter: SearchFilter) =>
  Boolean(
    filter.text ||
      filter.kind ||
      filter.categoryKey ||
      filter.documentType ||
      filter.city ||
      filter.dateFrom ||
      filter.dateTo ||
      filter.near,
  );

// What an edited alert keeps of what was given before, the text never stored.
export interface KeptFields {
  holderName?: boolean;
  idNumberLast4?: boolean;
}

// The issues of an alert, each on its path under `input`. A search alert needs
// a filter that narrows (else it would tell of every listing); a document
// alert a document type and the holder's name (two words at least) or the last
// four characters of the number, else it would tell of every document.
export function alertIssues(
  input: AlertInput,
  kept: KeptFields = {},
): FieldIssue[] {
  const issues: FieldIssue[] = [];
  if (input.kind === "SEARCH") {
    if (!input.filter || !narrows(input.filter)) {
      issues.push({ path: "input.filter", code: "validation.errors.required" });
    } else {
      issues.push(
        ...filterIssues(input.filter).map((issue) => ({
          ...issue,
          path: `input.${issue.path}`,
        })),
      );
    }
    return issues;
  }
  if (!input.documentType) {
    issues.push({
      path: "input.documentType",
      code: "validation.errors.required",
    });
  }
  const { holderName, idNumberLast4 } = input;
  const given =
    holderName || idNumberLast4 || kept.holderName || kept.idNumberLast4;
  if (!given) {
    issues.push({
      path: "input.holderName",
      code: "validation.errors.required",
    });
  }
  if (holderName && holderKeyOf(holderName) === null) {
    issues.push({
      path: "input.holderName",
      code: "validation.errors.invalid",
    });
  }
  if (idNumberLast4 && last4Key(idNumberLast4) === null) {
    issues.push({
      path: "input.idNumberLast4",
      code: "validation.errors.invalid",
    });
  }
  return issues;
}

// Whether a found document's keyed hashes satisfy a document alert: every
// hash the alert holds equals the document's, at least one is held, and the
// document lies within the alert's area when it names one.
export function documentAlertFits(
  alert: {
    holderHash: string | null;
    last4Hash: string | null;
    place: {
      point: { coordinates: readonly [number, number] };
      radiusM: number;
    } | null;
  },
  listing: {
    idHolderHash: string | null;
    idLast4Hash: string | null;
    place: { point: { coordinates: readonly [number, number] } };
  },
): boolean {
  if (alert.holderHash === null && alert.last4Hash === null) return false;
  if (alert.holderHash !== null && alert.holderHash !== listing.idHolderHash) {
    return false;
  }
  if (alert.last4Hash !== null && alert.last4Hash !== listing.idLast4Hash) {
    return false;
  }
  if (alert.place === null) return true;
  const centre: GeoPoint = fromGeoJson(alert.place.point);
  return (
    distanceM(centre, fromGeoJson(listing.place.point)) <= alert.place.radiusM
  );
}
