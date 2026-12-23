import { requireOrgAgent, requireUser, requireVerified } from "@/auth/guards";
import type { Resolvers } from "@/generated/graphql/resolvers";
import { maskEmail } from "@/shared/email";
import { fromGeoJson } from "@/shared/geo";
import { maskPhone } from "@/shared/phone";
import { throttleVisitor } from "@/throttle";
import { throttleOrganisation } from "../organisations.guards";
import { adminServices } from "./support";

// `createOrganisation`, `requestVerification` and `inviteMember` (it mails an
// address the caller chose) are counted against the account's budget after their
// guard (fail closed); the other writes are bounded by the administrators' own
// number. The invitation token is 256 bits.
// The public page reads no viewer: its fields are the public ones only, and the
// open items are the masked `PublicListing`.
export const organisationResolvers: Resolvers = {
  Viewer: {
    organisations: async (viewer, _, ctx) => {
      requireUser(ctx);
      return ctx.services.organisations.ofViewer(viewer);
    },
  },
  Query: {
    organisation: async (_, { slug }, ctx) =>
      (await requireOrgAgent(ctx, slug)).organisation,
    organisationBySlug: async (_, { slug }, ctx) => {
      await throttleVisitor(ctx);
      return ctx.services.organisations.publicBySlug(slug);
    },
    organisationMembers: async (_, { slug, first, after }, ctx) => {
      const { organisation, members } = await adminServices(ctx, slug);
      return members.list(organisation._id, { first, after });
    },
  },
  Mutation: {
    createOrganisation: async (_, { input }, ctx) => {
      const viewer = requireVerified(ctx);
      await throttleOrganisation(ctx, "organisation-write", viewer.id);
      return ctx.services.organisations.create(viewer, input);
    },
    updateOrganisation: async (_, { slug, input, version }, ctx) => {
      const { viewer, organisation } = await adminServices(ctx, slug);
      const { point, ...rest } = input;
      return ctx.services.organisations.update(
        viewer,
        organisation._id,
        { ...rest, ...(point !== undefined && { location: point }) },
        version,
      );
    },
    requestVerification: async (_, { slug, documents }, ctx) => {
      const { viewer, organisation } = await adminServices(ctx, slug);
      await throttleOrganisation(ctx, "verification-write", viewer.id);
      return ctx.services.organisations.requestVerification(
        viewer,
        organisation,
        documents,
      );
    },
    setSafePlace: async (_, { slug, safe }, ctx) => {
      const { viewer, organisation } = await adminServices(ctx, slug);
      return ctx.services.organisations.setSafePlace(
        viewer,
        organisation._id,
        safe,
      );
    },
    inviteMember: async (_, { slug, email, role }, ctx) => {
      requireVerified(ctx);
      const { viewer, organisation, members } = await adminServices(ctx, slug);
      await throttleOrganisation(ctx, "invitation-write", viewer.id);
      return members.invite(viewer, organisation._id, {
        email,
        role,
        language: ctx.language,
      });
    },
    acceptMembership: async (_, { token }, ctx) => {
      const viewer = requireUser(ctx);
      const { organisation, member } = await ctx.services.members.accept(
        viewer,
        token,
      );
      return { organisation, role: member.role };
    },
    setMemberRole: async (_, { slug, memberId, role }, ctx) => {
      const { organisation, members } = await adminServices(ctx, slug);
      return members.setRole(organisation._id, memberId, role);
    },
    removeMember: async (_, { slug, memberId }, ctx) => {
      const { organisation, members } = await adminServices(ctx, slug);
      return members.remove(organisation._id, memberId);
    },
  },
  Organisation: {
    id: (organisation) => organisation._id.toHexString(),
    point: (organisation) =>
      organisation.location && fromGeoJson(organisation.location),
  },
  PublicOrganisation: {
    verified: (organisation) => organisation.verifiedAt !== null,
    point: (organisation) =>
      organisation.location && fromGeoJson(organisation.location),
    items: (organisation, { first, after }, ctx) =>
      ctx.services.listings.openOfOrganisation(organisation._id, {
        first,
        after,
      }),
  },
  Member: {
    id: (member) => member._id.toHexString(),
    emailMasked: (member) =>
      member.email === null ? null : maskEmail(member.email),
    phoneMasked: (member, _, ctx) =>
      member.phone === null
        ? null
        : maskPhone(member.phone, ctx.services.countryDirectory),
  },
};
