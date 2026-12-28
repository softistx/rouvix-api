import { codes as accounts } from "@/modules/accounts/accounts.errors";
import { codes as ai } from "@/modules/ai/ai.errors";
import { codes as alerts } from "@/modules/alerts/alerts.errors";
import { codes as claims } from "@/modules/claims/claims.errors";
import { codes as config } from "@/modules/config/config.errors";
import { codes as conversations } from "@/modules/conversations/conversations.errors";
import { codes as documents } from "@/modules/documents/documents.errors";
import { codes as handovers } from "@/modules/handovers/handovers.errors";
import { codes as listings } from "@/modules/listings/listings.errors";
import { codes as matching } from "@/modules/matching/matching.errors";
import { codes as moderation } from "@/modules/moderation/moderation.errors";
import { codes as notifications } from "@/modules/notifications/notifications.errors";
import { codes as organisations } from "@/modules/organisations/organisations.errors";
import { codes as platform } from "@/modules/platform/platform.errors";
import { codes as register } from "@/modules/register/register.errors";
import { codes as throttle } from "@/throttle/throttle.errors";
import { defineCodes } from "./define-codes";

// Who is asking: shared by every module, so declared here.
export const auth = defineCodes("auth", [
  "unauthenticated",
  "forbidden",
  "unavailable",
  "client-header-required",
]);

// Malformed input: shared by every module, so declared here.
export const validation = defineCodes("validation", [
  "invalid-input",
  "required",
  "invalid",
  "invalid-format",
  "too-short",
  "too-long",
  "out-of-range",
  "too-few",
  "too-many",
]);

// Every code the API answers with, in module order: the inventory. tsc refuses
// a code that is not in it (`fail`, `FieldIssue`, `failOnFields`, `idsIssue`),
// and the coverage spec requires a message for each in every shipped language.
export const errorCodes = [
  ...auth,
  ...validation,
  ...accounts,
  ...ai,
  ...alerts,
  ...claims,
  ...config,
  ...conversations,
  ...documents,
  ...handovers,
  ...listings,
  ...matching,
  ...moderation,
  ...notifications,
  ...organisations,
  ...platform,
  ...register,
  ...throttle,
] as const;

export type ErrorCode = (typeof errorCodes)[number];
