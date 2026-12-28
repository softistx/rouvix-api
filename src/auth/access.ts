import type { ObjectId } from "mongodb";
import type { AccountUser } from "@/modules/accounts/accounts.repository";
import type { CountryDirectory } from "@/modules/config";
import type { AccountType, Auth } from "./auth";

// Who sends the request: the account of the verified Clavix token, or null. `id` is the
// account's id, a UUIDv7, which every write stamps as its actor. `phone` is
// the account's own: it never leaves the API but to its holder.
export interface Viewer {
  id: string;
  type: AccountType;
  // No name or photo: the identity is Clavix's, read live through the
  // `IdentityDirectory` (src/modules/accounts).
  // The profile's phone (or the legacy sign-in number), null until given: it
  // is required only to declare or claim.
  phone: string | null;
  // The number a legacy phone-code account proved (carried over from janus),
  // null otherwise. `phone` above is a display value, a claim the
  // holder typed: no security check reads it, only this one.
  provenPhone: string | null;
  locale: "fr" | "en";
  countryCode: string;
  trustScore: number;
  finderBadge: boolean;
  suspendedAt: Date | null;
  // The account's own address (its login), and whether its link was followed.
  email: string;
  emailVerified: boolean;
  createdAt: Date;
  // When the request's access token ends (its `exp`); null when no token was
  // read (a fake in a spec).
  sessionExpiresAt?: Date | null;
  // When the holder last signed in (the token's `auth_time`); null or absent
  // when the token does not say, which no check of freshness passes.
  authenticatedAt?: Date | null;
}

// What a viewer may do, from janus's relations: `platform:main` holds the
// platform's admins and moderators, `organisation:<id>` its admins and agents.
// An admin is an agent too, a platform admin a moderator. `denyAll` answers no
// to everything; a spec gives its own.
export interface Access {
  isOrgAgent(viewer: Viewer, organisationId: ObjectId): Promise<boolean>;
  isOrgAdmin(viewer: Viewer, organisationId: ObjectId): Promise<boolean>;
  isModerator(viewer: Viewer): Promise<boolean>;
  isPlatformAdmin(viewer: Viewer): Promise<boolean>;
  // Who the platform admin named moderators (account ids), and the naming or
  // removal of one: the relation `moderators` of `platform:main`. Both are
  // idempotent; an account that does not exist is the caller's to refuse.
  moderators(): Promise<string[]>;
  // Whether the account is staff (a moderator or the platform's admin).
  isStaff(account: Pick<Viewer, "id" | "type">): Promise<boolean>;
  setModerator(
    account: Pick<Viewer, "id" | "type">,
    on: boolean,
  ): Promise<void>;
}

export const denyAll: Access = {
  isOrgAgent: async () => false,
  isOrgAdmin: async () => false,
  isModerator: async () => false,
  isPlatformAdmin: async () => false,
  moderators: async () => [],
  isStaff: async () => false,
  setModerator: async () => undefined,
};

// The most moderators one page lists: the platform names a handful.
const MODERATORS_PAGE = 200;

// How the request's viewer is read: null for an anonymous request. A store
// that cannot answer rejects, and the request is answered 503.
export type ResolveViewer = (request: Request) => Promise<Viewer | null>;
export const anonymous: ResolveViewer = async () => null;

// The objects janus's permissions are asked about, and the viewer as subject.
export const PLATFORM = { type: "platform", id: "main" } as const;
export const organisationObject = (organisationId: ObjectId | string) =>
  ({
    type: "organisation",
    id:
      typeof organisationId === "string"
        ? organisationId
        : organisationId.toHexString(),
  }) as const;
export const subjectOf = (viewer: Pick<Viewer, "id" | "type">) =>
  ({ type: viewer.type, id: viewer.id }) as const;

// `Access` answered by janus's permissions.
export function janusAccess(auth: Pick<Auth, "permissions">): Access {
  const { permissions } = auth;
  return {
    isOrgAgent: (viewer, id) =>
      permissions.can(subjectOf(viewer), "work", organisationObject(id)),
    isOrgAdmin: (viewer, id) =>
      permissions.can(subjectOf(viewer), "manage", organisationObject(id)),
    isModerator: (viewer) =>
      permissions.can(subjectOf(viewer), "moderate", PLATFORM),
    isPlatformAdmin: (viewer) =>
      permissions.can(subjectOf(viewer), "manage", PLATFORM),
    isStaff: (account) =>
      permissions.can(subjectOf(account), "moderate", PLATFORM),
    moderators: async () => {
      const page = await permissions.holders(PLATFORM, "moderators", {
        first: MODERATORS_PAGE,
      });
      return page.items.map((holder) => holder.id);
    },
    setModerator: async (account, on) => {
      const holder = subjectOf(account);
      if (on) await permissions.grant(PLATFORM, "moderators", holder);
      else await permissions.revoke(PLATFORM, "moderators", holder);
    },
  };
}

// An account row as the API's viewer: what the token proved (`emailVerified`,
// the `exp` that ends the session) beside the app's profile. A suspension by
// moderation or one Clavix set (`user.disabled`) both read as `suspendedAt`.
export const viewerOf = (
  user: AccountUser,
  countries: Pick<CountryDirectory, "ofPhone" | "fallback">,
  token?: {
    emailVerified: boolean;
    expiresAt: Date;
    authenticatedAt?: Date | null;
  },
): Viewer => ({
  id: user.id,
  type: user.type,
  phone: user.contactPhone ?? user.provenPhone,
  provenPhone: user.provenPhone,
  locale: user.locale,
  // Set by the profile; the number's own country meanwhile.
  countryCode:
    user.countryCode ??
    countries.ofPhone(user.contactPhone ?? user.provenPhone ?? "") ??
    countries.fallback,
  trustScore: user.trustScore,
  finderBadge: user.finderBadge,
  suspendedAt: user.suspendedAt ?? user.disabledAt,
  email: user.email,
  emailVerified: token?.emailVerified ?? user.emailVerified,
  createdAt: user.createdAt,
  sessionExpiresAt: token?.expiresAt ?? null,
  authenticatedAt: token?.authenticatedAt ?? null,
});
