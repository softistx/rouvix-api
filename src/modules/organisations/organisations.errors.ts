import { ConflictError } from "@softistx/mongo";
import { defineCodes } from "@/i18n/define-codes";
import { fail, failOnFields } from "@/shared/errors";
import { locked as lock } from "@/shared/locked";

// The codes the module answers with (`organisations.errors.<slug>`): the
// inventory `ErrorCode` (src/i18n/codes.ts) gathers. Their messages are
// translations in the database (src/migrations), CONTEXT.md lists them.
export const codes = defineCodes("organisations", [
  "organisation-not-found",
  "member-not-found",
  "slug-taken",
  "slug-reserved",
  "already-member",
  "invitation-invalid",
  "last-admin",
  "stale-version",
  "verification-pending",
  "already-verified",
  "not-verified",
  "no-location",
  "verification-not-requested",
  "verification-not-verified",
  "logo-and-icon",
  "logo-not-found",
  "suspended",
  "quota-exceeded",
]);

// A slug that names no organisation, and one the viewer is no member of: the
// same answer, so nothing tells an outsider an organisation exists.
export const organisationNotFound = () =>
  fail("organisations.errors.organisation-not-found", { status: 404 });

// A member id of no live member of the organisation: another organisation's
// member is found by nobody (`scoped`), so it is this too.
export const memberNotFound = () =>
  fail("organisations.errors.member-not-found", { status: 404 });

export const slugTaken = (slug: string) =>
  failOnFields(
    "organisations.errors.slug-taken",
    [
      {
        path: "slug",
        code: "organisations.errors.slug-taken",
        params: { slug },
      },
    ],
    { status: 409, params: { slug } },
  );

// A slug that is one of the UI's own top-level routes (`reservedSlugs`).
export const slugReserved = (slug: string) =>
  failOnFields(
    "organisations.errors.slug-reserved",
    [
      {
        path: "slug",
        code: "organisations.errors.slug-reserved",
        params: { slug },
      },
    ],
    { status: 400, params: { slug } },
  );

// The e-mail address is already invited or a member of the organisation.
export const alreadyMember = () =>
  failOnFields(
    "organisations.errors.already-member",
    [{ path: "email", code: "organisations.errors.already-member" }],
    { status: 409 },
  );

// An unknown, expired or somebody else's token: one answer for the three.
export const invitationInvalid = () =>
  fail("organisations.errors.invitation-invalid", { status: 404 });

// The organisation would be left with no administrator.
export const lastAdmin = () =>
  fail("organisations.errors.last-admin", { status: 409 });

// A verification request while one waits for a moderator.
export const verificationPending = () =>
  fail("organisations.errors.verification-pending", { status: 409 });

// A verification request from an organisation that already wears the badge.
export const alreadyVerified = () =>
  fail("organisations.errors.already-verified", { status: 409 });

// The safe-place flag of an organisation that is not verified.
export const notVerified = () =>
  fail("organisations.errors.not-verified", { status: 409 });

// The safe-place flag of an organisation with no address or map point: nobody
// could find it.
export const noLocation = () =>
  fail("organisations.errors.no-location", { status: 409 });

// A moderator's grant or reject of an organisation that has no request
// waiting (answered, withdrawn or never made).
export const verificationNotRequested = (status: string) =>
  fail("organisations.errors.verification-not-requested", {
    status: 409,
    params: { status },
  });

// A moderator's revoke of an organisation that does not wear the badge.
export const verificationNotVerified = (status: string) =>
  fail("organisations.errors.verification-not-verified", {
    status: 409,
    params: { status },
  });

// A picture and a symbol both given: an organisation wears one of them.
export const logoAndIcon = () =>
  failOnFields(
    "organisations.errors.logo-and-icon",
    [{ path: "iconName", code: "organisations.errors.logo-and-icon" }],
    { status: 400 },
  );

// A logo key unknown, of another kind, another account's, too old or already
// attached: one answer for them all.
export const logoNotFound = () =>
  failOnFields(
    "organisations.errors.logo-not-found",
    [{ path: "logoKey", code: "organisations.errors.logo-not-found" }],
    { status: 404 },
  );

// A write of an organisation the platform suspended: it is read-only.
export const organisationSuspended = () =>
  fail("organisations.errors.suspended", { status: 403 });

// The organisation holds as many members, or register entries, as its quota
// allows.
export const quotaExceeded = (limit: number) =>
  fail("organisations.errors.quota-exceeded", {
    status: 409,
    params: { limit },
  });

export const staleVersion = () =>
  fail("organisations.errors.stale-version", { status: 409 });

// Writes on an organisation's members serialise on its document; a write that
// keeps losing is the whole-call 409 `stale-version`.
export const locked = <T>(write: () => Promise<T>) =>
  lock(false, write, { stale: staleVersion });

// The same for a write that names the version it read: a lost version is the
// 409 at once, nothing retried.
export const lockedOn = <T>(write: () => Promise<T>) =>
  lock(true, write, { stale: staleVersion, lost: [ConflictError] });
