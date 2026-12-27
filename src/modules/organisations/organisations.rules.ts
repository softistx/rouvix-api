import { type FieldIssue, idsIssue } from "@/shared/errors";
import { normalizePhone } from "@/shared/phone";
import { ICON_NAME, MAX_ICON_NAME } from "./models/organisations.model";

// The phone of an input as the API stores it (E.164), or the issue on `path`.
export function phoneOf(
  input: string,
  path = "phone",
): { phone: string } | { issue: FieldIssue } {
  const phone = normalizePhone(input);
  return phone === null
    ? { issue: { path, code: "validation.errors.invalid-format" } }
    : { phone };
}

// Whether `viewer` may take the invitation `invited`: its e-mail is the
// viewer's own address and the viewer proved it, or, for an invitation issued
// to a phone, that number is the one janus proved for the viewer. A profile
// phone (`contactPhone`) is a claim and never counts.
export function mayTake(
  invited: { email: string | null; phone: string | null },
  viewer: {
    email: string;
    emailVerified: boolean;
    provenPhone: string | null;
  },
): boolean {
  if (invited.email !== null) {
    return (
      viewer.emailVerified &&
      invited.email.toLowerCase() === viewer.email.toLowerCase()
    );
  }
  return invited.phone !== null && invited.phone === viewer.provenPhone;
}

// The words an organisation's slug may not be: the top-level routes of
// rouvix-ui (an organisation is reached at `/:slug`, so a slug equal to one of
// them would shadow the page; the staff pages sit at the root since the
// tenant is implicit: `/organisation`, `/register`, `/members`,
// `/administration`), the API's own paths, and words that would read as the
// platform itself. Lower case, as slugs are.
export const reservedSlugs: ReadonlySet<string> = new Set([
  "sign-in",
  "sign-out",
  "sign-up",
  "login",
  "logout",
  "register",
  "auth",
  "search",
  "map",
  "items",
  "item",
  "declare",
  "claim",
  "claims",
  "me",
  "messages",
  "alerts",
  "settings",
  "moderation",
  "orgs",
  "org",
  "organisations",
  "organisation",
  "verify",
  "privacy",
  "terms",
  "help",
  "support",
  "about",
  "contact",
  "new",
  "admin",
  "administration",
  "platform",
  "rouvix",
  "api",
  "graphql",
  "health",
  "ready",
  "media",
  "assets",
  "static",
  "manifest",
  "sw",
  "worker",
  "offline",
  "favicon",
  "robots",
  "sitemap",
  "poster",
  "receipt",
  "receipts",
  "reports",
  "report",
  "notifications",
  "listings",
  "members",
  "geocode",
  "webhooks",
  "account",
  "null",
  "undefined",
]);

export const isReservedSlug = (slug: string) => reservedSlugs.has(slug);

// Whether a member counts as an administrator the organisation still has.
export const holdsAdmin = (member: {
  role: "AGENT" | "ADMIN";
  status: "INVITED" | "ACTIVE";
}) => member.role === "ADMIN" && member.status === "ACTIVE";

export const MAX_DOCUMENTS = 5;

// The issues of the documents a verification request sends: one to five media
// keys, each the requester's own upload of the documents kind, none repeated
// nor already on another request (`free` holds the keys that may be attached).
export function documentIssues(
  keys: readonly string[],
  free: ReadonlySet<string>,
): FieldIssue[] {
  if (keys.length === 0) {
    return [{ path: "documents", code: "validation.errors.required" }];
  }
  if (keys.length > MAX_DOCUMENTS) {
    return [
      {
        path: "documents",
        code: "validation.errors.too-many",
        params: { max: MAX_DOCUMENTS },
      },
    ];
  }
  const seen = new Set<string>();
  return keys.flatMap((key, i) => {
    const repeated = seen.has(key);
    seen.add(key);
    return repeated || !free.has(key)
      ? [idsIssue(i, "validation.errors.invalid", undefined, "documents")]
      : [];
  });
}

// A profile field that may be cleared elsewhere but not here: stating null for
// the name, the kind, the town or the retention delay is refused as required.
const REQUIRED_PROFILE = [
  "name",
  "kind",
  "city",
  "destructionDelayDays",
] as const;

export function profileIssues(input: Record<string, unknown>): FieldIssue[] {
  const issues: FieldIssue[] = REQUIRED_PROFILE.filter(
    (key) => input[key] === null,
  ).map((path) => ({ path, code: "validation.errors.required" as const }));
  const icon = input["iconName"];
  if (
    typeof icon === "string" &&
    (icon.length > MAX_ICON_NAME || !ICON_NAME.test(icon))
  ) {
    issues.push({ path: "iconName", code: "validation.errors.invalid-format" });
  }
  return issues;
}
