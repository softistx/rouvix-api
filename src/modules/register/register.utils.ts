import type { ObjectId } from "mongodb";
import { fromGeoJson } from "@/modules/config";
import type { ListingContent } from "@/modules/listings";
import { dateString } from "@/modules/listings";
import type { OrganisationDocument } from "@/modules/organisations";
import type { RegisterEvent, RegisterEventType } from "./models";

// One line of the history of an entry.
export const eventOf = (
  by: string,
  type: RegisterEventType,
  at: Date,
  detail: string | null = null,
): RegisterEvent => ({ at, by, type, detail });

// What an entry says of itself when its organisation publishes it as a FOUND
// listing: the item kept at the organisation, at its address and point. A
// found item has one to three questions only the owner can answer.
export function listingContentOf(
  entry: {
    categoryKey: string;
    title: string;
    description: string | null;
    foundAt: Date;
    photoKeys: string[];
  },
  organisation: Pick<
    OrganisationDocument,
    "countryCode" | "name" | "address" | "city" | "location"
  > & { _id: ObjectId },
  extra: Pick<ListingContent, "attributes" | "questions" | "documentType">,
  photoKeys: string[] = entry.photoKeys,
): ListingContent | null {
  if (organisation.location === null) return null;
  return {
    countryCode: organisation.countryCode,
    categoryKey: entry.categoryKey,
    documentType: extra.documentType,
    title: entry.title,
    description: entry.description,
    attributes: extra.attributes,
    photoKeys,
    place: {
      label: organisation.address ?? organisation.name,
      point: fromGeoJson(organisation.location),
      keptAt: "AT_ORGANISATION",
      city: organisation.city,
    },
    date: dateString(entry.foundAt),
    questions: extra.questions,
  };
}
