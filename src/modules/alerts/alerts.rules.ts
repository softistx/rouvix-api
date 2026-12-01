import { distanceM, fromGeoJson, type GeoPoint } from "@/modules/config";
import {
  holderKeyOf,
  LAST_CHARACTERS,
  normaliseNumber,
} from "@/modules/listings";
import { filterIssues, type SearchFilter } from "@/modules/search";
import type { FieldIssue } from "@/shared/errors";

// How many saved alerts an account holds (spec §5.8).
export const MAX_ALERTS = 10;

export interface AlertInput {
  kind: "SEARCH" | "MY_DOCUMENT";
  filter?: SearchFilter | null | undefined;
  documentType?: string | null | undefined;
  holderName?: string | null | undefined;
  idNumberLast4?: string | null | undefined;
}

// The characters of a number's end as they are compared: letters and digits,
// upper case; null unless there are exactly four.
export function last4Key(raw: string): string | null {
  const key = normaliseNumber(raw);
  return key.length === LAST_CHARACTERS ? key : null;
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

// The issues of an alert, each on its path under `input`. A search alert needs
// a filter that narrows (else it would tell of every listing); a document
// alert a document type and the holder's name (two words at least) or the last
// four characters of the number, else it would tell of every document.
export function alertIssues(input: AlertInput): FieldIssue[] {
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
  if (!holderName && !idNumberLast4) {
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
