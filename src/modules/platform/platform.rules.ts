import { searchFilter } from "@softistx/mongo/search";

// How old a sign-in may be for a change to the operators.
export const FRESH_FOR_MS = 10 * 60 * 1000;

// Whether the sign-in is recent enough; an unknown time is not.
export const isFresh = (
  authenticatedAt: Date | null | undefined,
  now: Date,
): boolean =>
  authenticatedAt !== null &&
  authenticatedAt !== undefined &&
  now.getTime() - authenticatedAt.getTime() <= FRESH_FOR_MS;

// What the console's list of organisations may be narrowed by.
export interface OrganisationFilter {
  status?: "ACTIVE" | "SUSPENDED" | null | undefined;
  plan?: "FREE" | "PRO" | "ENTERPRISE" | null | undefined;
  search?: string | null | undefined;
}

// The stored filter of the list: every word typed matches inside the name, the
// slug or the city. A document written before these fields is active and on
// the free plan.
export function organisationFilter({
  status,
  plan,
  search,
}: OrganisationFilter) {
  const clauses: Record<string, unknown>[] = [];
  if (status === "ACTIVE") clauses.push({ suspendedAt: null });
  if (status === "SUSPENDED") clauses.push({ suspendedAt: { $ne: null } });
  if (plan) {
    clauses.push({ plan: plan === "FREE" ? { $in: ["FREE", null] } : plan });
  }
  const words = searchFilter(search, {
    field: ["name", "slug", "city"],
    mode: "raw",
  });
  if (Object.keys(words).length > 0) clauses.push(words);
  return clauses.length > 0 ? { $and: clauses } : {};
}
