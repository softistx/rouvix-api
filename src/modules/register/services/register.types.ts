import type { ReadDocumentOf } from "@softistx/mongo";
import type { ClaimsService } from "@/modules/claims";
import type { CategoriesService } from "@/modules/config";
import type { Directory } from "@/modules/conversations";
import type { HandoversService } from "@/modules/handovers";
import type { ListingContent, ListingsService } from "@/modules/listings";
import type { OrganisationsService } from "@/modules/organisations";
import type { Now } from "@/shared/dates";
import type { registerEntries } from "../models";

export type RegisterEntryDocument = ReadDocumentOf<typeof registerEntries>;

export interface RegisterDeps {
  listings: Pick<
    ListingsService,
    | "declare"
    | "close"
    | "discardUnlisted"
    | "upload"
    | "countOpenOfOrganisation"
    | "claimableIdsOfOrganisation"
  >;
  handovers: Pick<
    HandoversService,
    "find" | "confirm" | "openOfListing" | "agreedOfListing"
  >;
  categories: Pick<CategoriesService, "list">;
  // The documents the verification requests carry: none goes on an entry.
  organisations: Pick<OrganisationsService, "documentKeysOnRequests">;
  // Read through a function: the claims are wired after the register.
  claims: () => Pick<ClaimsService, "countWaiting" | "waitingListingIds">;
  // The names the conversations show (identity port).
  directory: Pick<Directory, "profile">;
  now: Now;
}

// What an intake states: the item and where it is kept. `foundAt` is the day
// it was found (`YYYY-MM-DD`).
export interface IntakeInput {
  receivedFrom?: string | null | undefined;
  foundAt: string;
  categoryKey: string;
  title: string;
  description?: string | null | undefined;
  photoKeys: string[];
  documentKeys?: string[] | null | undefined;
  storage?:
    | { shelf?: string | null | undefined; box?: string | null | undefined }
    | null
    | undefined;
}

// A field given is the new value; `null` clears `receivedFrom` and
// `description` and is "absent" for the required ones.
export interface EditInput {
  receivedFrom?: string | null | undefined;
  foundAt?: string | null | undefined;
  categoryKey?: string | null | undefined;
  title?: string | null | undefined;
  description?: string | null | undefined;
  photoKeys?: string[] | null | undefined;
  documentKeys?: string[] | null | undefined;
  storage?: IntakeInput["storage"];
}

// What publishing as a FOUND listing adds: what the register does not hold.
export type PublishInput = Pick<
  ListingContent,
  "attributes" | "questions" | "documentType"
> & { photoKeys?: string[] | null | undefined };
