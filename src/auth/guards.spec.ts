import { describe, expect, test } from "bun:test";
import { ObjectId } from "mongodb";
import { refusal } from "~/refusals";
import type { Access, Viewer } from "./access";
import {
  editsOwned,
  requireDeclarant,
  requireListingEditor,
  requireModerator,
  requireOrgAdmin,
  requireOrgAgent,
  requirePlatformAdmin,
  requireUser,
  requireVerified,
  requireViewer,
} from "./guards";

const organisation = { _id: new ObjectId(), slug: "mairie" };
const viewer = (suspendedAt: Date | null = null): Viewer => ({
  id: "01933333-3333-7333-8333-333333333333",
  type: "user",
  phone: "+237600000001",
  provenPhone: null,
  locale: "fr",
  countryCode: "CM",
  trustScore: 50,
  finderBadge: false,
  suspendedAt,
  email: "test@rouvix.test",
  emailVerified: true,
  createdAt: new Date(),
});

// An access that grants what is listed, and a directory that knows `mairie`.
const ctx = (
  who: Viewer | null,
  held: Partial<Record<keyof Access, boolean>> = {},
) => ({
  viewer: who,
  access: {
    isOrgAgent: async () => held.isOrgAgent ?? false,
    isOrgAdmin: async () => held.isOrgAdmin ?? false,
    isModerator: async () => held.isModerator ?? false,
    isPlatformAdmin: async () => held.isPlatformAdmin ?? false,
    isStaff: async () => false,
    moderators: async () => [],
    setModerator: async () => undefined,
  } satisfies Access,
  organisations: {
    bySlug: async (slug: string) =>
      slug === "mairie" ? (organisation as never) : undefined,
    byId: async () => undefined,
  },
});

const codeOf = async (promise: Promise<unknown>) =>
  (await refusal(promise)).extensions["code"];
const statusOf = async (promise: Promise<unknown>) =>
  (await refusal(promise)).extensions["http"];

describe("requireViewer and requireUser", () => {
  test("no viewer is a 401", () => {
    expect(() => requireViewer({ viewer: null })).toThrow();
    return expect(
      codeOf(Promise.resolve().then(() => requireUser({ viewer: null }))),
    ).resolves.toBe("auth.errors.unauthenticated");
  });

  test("a suspended account is refused with accounts.errors.suspended, 403", async () => {
    const suspended = viewer(new Date());
    const attempt = () =>
      Promise.resolve().then(() => requireUser({ viewer: suspended }));
    expect(await codeOf(attempt())).toBe("accounts.errors.suspended");
    expect(await statusOf(attempt())).toEqual({ status: 403 });
  });

  test("a signed-in account passes", () => {
    const who = viewer();
    expect(requireUser({ viewer: who })).toBe(who);
  });
});

describe("requireDeclarant", () => {
  test("needs a phone first, then a proved address, after requireUser's refusals", async () => {
    const attempt = (who: Viewer | null) =>
      Promise.resolve().then(() => requireDeclarant({ viewer: who }));
    expect(await codeOf(attempt(null))).toBe("auth.errors.unauthenticated");
    expect(await codeOf(attempt(viewer(new Date())))).toBe(
      "accounts.errors.suspended",
    );
    const noPhone = { ...viewer(), phone: null, emailVerified: false };
    expect(await codeOf(attempt(noPhone))).toBe(
      "accounts.errors.phone-required",
    );
    expect(await statusOf(attempt(noPhone))).toEqual({ status: 403 });
    const unproved = { ...viewer(), emailVerified: false };
    expect(await codeOf(attempt(unproved))).toBe(
      "accounts.errors.email-not-verified",
    );
  });

  test("a viewer with both passes", () => {
    const who = viewer();
    expect(requireDeclarant({ viewer: who })).toBe(who);
  });
});

describe("requireVerified", () => {
  const attempt = (who: Viewer | null) =>
    Promise.resolve().then(() => requireVerified({ viewer: who }));

  test("needs a proved address, with no phone asked", async () => {
    expect(await codeOf(attempt(null))).toBe("auth.errors.unauthenticated");
    const unproved = { ...viewer(), phone: null, emailVerified: false };
    expect(await codeOf(attempt(unproved))).toBe(
      "accounts.errors.email-not-verified",
    );
    const noPhone = { ...viewer(), phone: null };
    expect(await attempt(noPhone)).toBe(noPhone);
  });
});

describe("requireOrgAgent and requireOrgAdmin", () => {
  test("an unknown slug and a non-member are the same 404", async () => {
    const outsider = ctx(viewer());
    expect(await codeOf(requireOrgAgent(outsider, "nowhere"))).toBe(
      "organisations.errors.organisation-not-found",
    );
    expect(await codeOf(requireOrgAgent(outsider, "mairie"))).toBe(
      "organisations.errors.organisation-not-found",
    );
    expect(await statusOf(requireOrgAgent(outsider, "mairie"))).toEqual({
      status: 404,
    });
  });

  test("an agent passes the agent guard and is forbidden the admin one", async () => {
    const agent = ctx(viewer(), { isOrgAgent: true });
    expect((await requireOrgAgent(agent, "mairie")).organisation).toBe(
      organisation as never,
    );
    expect(await codeOf(requireOrgAdmin(agent, "mairie"))).toBe(
      "auth.errors.forbidden",
    );
  });

  test("an admin passes both", async () => {
    const admin = ctx(viewer(), { isOrgAgent: true, isOrgAdmin: true });
    expect((await requireOrgAdmin(admin, "mairie")).organisation).toBe(
      organisation as never,
    );
  });

  test("an anonymous request is a 401 before the organisation is read", async () => {
    expect(await codeOf(requireOrgAgent(ctx(null), "mairie"))).toBe(
      "auth.errors.unauthenticated",
    );
  });
});

describe("a suspended organisation", () => {
  const closed = { ...organisation, suspendedAt: new Date() };
  const of = (
    reading: boolean,
    held: Partial<Record<keyof Access, boolean>>,
  ) => {
    const base = ctx(viewer(), held);
    return {
      ...base,
      reading,
      organisations: {
        ...base.organisations,
        bySlug: async () => closed as never,
      },
    };
  };
  const member = { isOrgAgent: true, isOrgAdmin: true };

  test("both guards refuse its members' writes and let their reads pass", async () => {
    for (const guard of [requireOrgAgent, requireOrgAdmin]) {
      expect(await codeOf(guard(of(false, member), "mairie"))).toBe(
        "organisations.errors.suspended",
      );
      expect((await guard(of(true, member), "mairie")).organisation).toBe(
        closed as never,
      );
    }
  });

  test("an outsider still gets the 404, not the suspension", async () => {
    expect(await codeOf(requireOrgAgent(of(false, {}), "mairie"))).toBe(
      "organisations.errors.organisation-not-found",
    );
  });
});

describe("requireModerator and requirePlatformAdmin", () => {
  test("a moderator passes the first only, a platform admin the second", async () => {
    const moderator = ctx(viewer(), { isModerator: true });
    expect(await requireModerator(moderator)).toBeDefined();
    expect(await codeOf(requirePlatformAdmin(moderator))).toBe(
      "auth.errors.forbidden",
    );
    const owner = ctx(viewer(), { isModerator: true, isPlatformAdmin: true });
    expect(await requirePlatformAdmin(owner)).toBeDefined();
  });

  test("a plain account passes neither", async () => {
    expect(await codeOf(requireModerator(ctx(viewer())))).toBe(
      "auth.errors.forbidden",
    );
    expect(await codeOf(requirePlatformAdmin(ctx(viewer())))).toBe(
      "auth.errors.forbidden",
    );
  });
});

describe("a suspended account passes none", () => {
  const suspended = viewer(new Date());
  const all = {
    isOrgAgent: true,
    isOrgAdmin: true,
    isModerator: true,
    isPlatformAdmin: true,
  };
  const expected = "accounts.errors.suspended";

  test("not even with every right granted", async () => {
    const who = ctx(suspended, all);
    expect(await codeOf(requireOrgAgent(who, "mairie"))).toBe(expected);
    expect(await codeOf(requireOrgAdmin(who, "mairie"))).toBe(expected);
    expect(await codeOf(requireModerator(who))).toBe(expected);
    expect(await codeOf(requirePlatformAdmin(who))).toBe(expected);
  });
});

describe("requireListingEditor and editsOwned", () => {
  const listing = (
    authorId: string,
    orgId: typeof organisation._id | null,
  ) => ({ authorId, orgId });
  const me = viewer();

  test("its author edits it, an anonymous request is a 401", async () => {
    const found = await requireListingEditor(ctx(me), async () =>
      listing(me.id, null),
    );
    expect(found.listing.authorId).toBe(me.id);
    expect(
      await codeOf(
        requireListingEditor(ctx(null), async () => listing(me.id, null)),
      ),
    ).toBe("auth.errors.unauthenticated");
  });

  test("a listing that is not there, and one of someone else's, are the same 404", async () => {
    expect(
      await codeOf(requireListingEditor(ctx(me), async () => undefined)),
    ).toBe("listings.errors.listing-not-found");
    expect(
      await codeOf(
        requireListingEditor(ctx(me), async () =>
          listing("someone-else", null),
        ),
      ),
    ).toBe("listings.errors.listing-not-found");
    expect(
      await statusOf(
        requireListingEditor(ctx(me), async () =>
          listing("someone-else", null),
        ),
      ),
    ).toEqual({ status: 404 });
  });

  test("an agent of the listing's organisation edits it, an agent of another does not", async () => {
    const agent = ctx(me, { isOrgAgent: true });
    expect(
      (
        await requireListingEditor(agent, async () =>
          listing("someone-else", organisation._id),
        )
      ).viewer,
    ).toBe(me);
    expect(
      await editsOwned(ctx(me), me, listing("someone-else", organisation._id)),
    ).toBe(false);
    expect(await editsOwned(agent, me, listing("someone-else", null))).toBe(
      false,
    );
  });

  test("a suspended account edits nothing, not even its own", async () => {
    const suspended = viewer(new Date());
    expect(
      await codeOf(
        requireListingEditor(ctx(suspended), async () =>
          listing(suspended.id, null),
        ),
      ),
    ).toBe("accounts.errors.suspended");
  });
});
