import type { ObjectId } from "mongodb";
import type { Access, Viewer } from "@/auth/access";
import type { Context } from "@/http/context";
import {
  emailNotVerified,
  phoneRequired,
} from "@/modules/accounts/accounts.errors";
import { organisationSuspended } from "@/modules/organisations/organisations.errors";
import { fail } from "@/shared/errors";

type GuardContext = Pick<
  Context,
  "viewer" | "access" | "organisations" | "reading"
>;

// Refuses a write of something that belongs to an organisation the platform
// suspended (403 `organisations.errors.suspended`); a query passes, and so
// does what belongs to none. A request not known to be a query is held to be a
// write. Called after the guard's own refusals.
export async function requireWritable(
  ctx: Pick<Context, "organisations" | "reading">,
  organisationId: ObjectId | null,
) {
  if (ctx.reading || organisationId === null) return;
  const organisation = await ctx.organisations.byId(organisationId);
  if (organisation?.suspendedAt) throw organisationSuspended();
}

// The signed-in viewer, or a 401.
export function requireViewer(ctx: Pick<Context, "viewer">) {
  if (!ctx.viewer) throw fail("auth.errors.unauthenticated", { status: 401 });
  return ctx.viewer;
}

// Whether the account is suspended, or disabled: it passes no guard of an
// account, and its moderator rights show nothing (a picture's included).
export const isSuspended = (viewer: Pick<Viewer, "suspendedAt">) =>
  viewer.suspendedAt !== null;

// The signed-in viewer, when the account is not suspended: 401 without one,
// 403 `accounts.errors.suspended` for a suspended account, which passes no
// guard of this file. What every operation of an account calls first.
export function requireUser(ctx: Pick<Context, "viewer">) {
  const viewer = requireViewer(ctx);
  if (isSuspended(viewer)) {
    throw fail("accounts.errors.suspended", { status: 403 });
  }
  return viewer;
}

// The signed-in account that may declare an item or claim a listing: a phone
// number on its profile (403 `accounts.errors.phone-required`) and an e-mail
// address it proved (403 `accounts.errors.email-not-verified`), after
// `requireUser`'s refusals. Every other operation of an account needs neither.
export function requireDeclarant(ctx: Pick<Context, "viewer">) {
  const viewer = requireUser(ctx);
  if (viewer.phone === null) throw phoneRequired();
  if (!viewer.emailVerified) throw emailNotVerified();
  return viewer;
}

// The signed-in account that proved its e-mail address (403
// `accounts.errors.email-not-verified`), after `requireUser`'s refusals: what
// creating an organisation and inviting a member need, since both hand out
// rights over other people.
export function requireVerified(ctx: Pick<Context, "viewer">) {
  const viewer = requireUser(ctx);
  if (!viewer.emailVerified) throw emailNotVerified();
  return viewer;
}

// The organisation `slug` names, when the viewer works in it: `requireUser`'s
// refusals, then 404 `organisations.errors.organisation-not-found` for a slug
// that names no organisation AND for one the viewer is no member of, so
// nothing tells an outsider an organisation exists. What every read of an
// organisation's data calls first (an agent's right; an admin has it too).
// A write of a suspended organisation is refused last (`requireWritable`).
export async function requireOrgAgent(ctx: GuardContext, slug: string) {
  const found = await agentOf(ctx, slug);
  if (!ctx.reading && found.organisation.suspendedAt) {
    throw organisationSuspended();
  }
  return found;
}

async function agentOf(ctx: GuardContext, slug: string) {
  const viewer = requireUser(ctx);
  const organisation = await ctx.organisations.bySlug(slug);
  if (
    organisation === undefined ||
    !(await ctx.access.isOrgAgent(viewer, organisation._id))
  ) {
    throw fail("organisations.errors.organisation-not-found", { status: 404 });
  }
  return { viewer, organisation };
}

// The organisation `slug` names, when the viewer administers it:
// requireOrgAgent's refusals, then 403 `auth.errors.forbidden` for a member
// who is only an agent.
export async function requireOrgAdmin(ctx: GuardContext, slug: string) {
  const found = await agentOf(ctx, slug);
  if (!(await ctx.access.isOrgAdmin(found.viewer, found.organisation._id))) {
    throw fail("auth.errors.forbidden", { status: 403 });
  }
  if (!ctx.reading && found.organisation.suspendedAt) {
    throw organisationSuspended();
  }
  return found;
}

// The viewer, when the platform named them a moderator (a platform admin is
// one): requireUser's refusals, then 403.
export async function requireModerator(ctx: GuardContext) {
  const viewer = requireUser(ctx);
  if (!(await ctx.access.isModerator(viewer))) {
    throw fail("auth.errors.forbidden", { status: 403 });
  }
  return viewer;
}

// The viewer, when they are the platform's admin: requireUser's refusals,
// then 403.
export async function requirePlatformAdmin(ctx: GuardContext) {
  const viewer = requireUser(ctx);
  if (!(await ctx.access.isPlatformAdmin(viewer))) {
    throw fail("auth.errors.forbidden", { status: 403 });
  }
  return viewer;
}

// Whether the viewer may edit something authored by `authorId` that may belong
// to an organisation's register: its author, or an agent of that organisation.
// The one place the rule is written; refuses nothing itself.
export async function editsOwned(
  ctx: { access: Pick<Access, "isOrgAgent"> },
  viewer: Viewer,
  owned: { authorId: string; orgId: ObjectId | null },
) {
  return (
    owned.authorId === viewer.id ||
    (owned.orgId !== null && (await ctx.access.isOrgAgent(viewer, owned.orgId)))
  );
}

// The listing `find` reads, when the viewer may edit it: `requireUser`'s
// refusals, then 404 `listings.errors.listing-not-found` for a listing that
// does not exist and for one the viewer may not edit alike. What every write
// of a listing, and the author's own read of it, calls first.
export async function requireListingEditor<
  L extends { authorId: string; orgId: ObjectId | null },
>(ctx: GuardContext, find: () => Promise<L | undefined>) {
  const viewer = requireUser(ctx);
  const listing = await find();
  if (listing === undefined || !(await editsOwned(ctx, viewer, listing))) {
    throw fail("listings.errors.listing-not-found", { status: 404 });
  }
  await requireWritable(ctx, listing.orgId);
  return { viewer, listing };
}
