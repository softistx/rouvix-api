import { beforeEach, describe, expect, test } from "bun:test";
import { type Viewer, viewerOf } from "@/auth/access";
import { mongo } from "@/config/db";
import { scoped } from "@/tenancy";
import { type AuthApp, authApp } from "~/auth";
import { cameroon } from "~/countries";
import { clearDatabase } from "~/db";
import { accountOf, fakeE164, fakeEmail, signedIn } from "~/fixtures";
import { issuesOf, refusal } from "~/refusals";
import { OrganisationRelations } from "../organisations.janus";
import { newInvitation } from "../organisations.utils";
import { MembersService } from "./members.service";
import { OrganisationsService } from "./organisations.service";

let kit: AuthApp;
let organisations: OrganisationsService;
let members: MembersService;

beforeEach(async () => {
  await clearDatabase();
  kit = authApp();
  const relations = new OrganisationRelations(kit.auth);
  organisations = new OrganisationsService(mongo, kit.auth, relations, {
    safePlaces: {
      syncPartner: async () => undefined as never,
      dropPartner: async () => undefined,
    },
    uploads: { upload: async () => undefined },
    deposits: { documentKeysCarried: async () => new Set<string>() },
    now: () => new Date(),
  } as never);
  members = new MembersService(
    mongo,
    relations,
    () => new Date(kit.clock.now()),
    { send: () => {} },
  );
});

const viewerAt = async (n: number): Promise<Viewer> =>
  viewerOf((await signedIn(kit, { phone: fakeE164(n) })).account, cameroon);

// A viewer whose e-mail address was never proved.
const unverifiedAt = async (n: number): Promise<Viewer> =>
  viewerOf(
    (await accountOf(kit, fakeE164(n), "Unproved", false)) as never,
    cameroon,
  );

async function organisationOf(slug: string, admin: Viewer) {
  return organisations.create(admin, {
    name: `Mairie ${slug}`,
    kind: "TOWN_HALL",
    slug,
    city: "Douala",
  });
}

describe("invite", () => {
  test("keeps the e-mail in lower case and only the hash of the token", async () => {
    const admin = await viewerAt(1);
    const organisation = await organisationOf("mairie", admin);
    const { member, token } = await members.invite(admin, organisation._id, {
      email: ` ${fakeEmail(fakeE164(2)).toUpperCase()} `,
      role: "AGENT",
      language: "fr",
    });
    expect(member).toMatchObject({
      email: fakeEmail(fakeE164(2)),
      phone: null,
      status: "INVITED",
      accountId: null,
      role: "AGENT",
    });
    expect(JSON.stringify(member)).not.toContain(token);
    expect(member.tokenHash).toHaveLength(64);
  });

  test("a second invitation to the same address replaces the first token", async () => {
    const admin = await viewerAt(1);
    const guest = await viewerAt(2);
    const organisation = await organisationOf("mairie", admin);
    const first = await members.invite(admin, organisation._id, {
      email: fakeEmail(fakeE164(2)),
      role: "AGENT",
      language: "fr",
    });
    const second = await members.invite(admin, organisation._id, {
      email: fakeEmail(fakeE164(2)),
      role: "ADMIN",
      language: "fr",
    });
    expect(second.member.id).toBe(first.member.id);
    expect(second.member.role).toBe("ADMIN");
    const stale = await refusal(members.accept(guest, first.token));
    expect(stale.extensions["code"]).toBe(
      "organisations.errors.invitation-invalid",
    );
    expect((await members.accept(guest, second.token)).member.role).toBe(
      "ADMIN",
    );
  });

  test("an active member's address is refused as already a member", async () => {
    const admin = await viewerAt(1);
    const organisation = await organisationOf("mairie", admin);
    const issues = await issuesOf(
      members.invite(admin, organisation._id, {
        email: admin.email,
        role: "AGENT",
        language: "fr",
      }),
    );
    expect(issues).toMatchObject([
      { path: "email", code: "organisations.errors.already-member" },
    ]);
  });
});

describe("accept", () => {
  async function invited(admin: Viewer, guest: Viewer, slug = "mairie") {
    const organisation = await organisationOf(slug, admin);
    const { token, member } = await members.invite(admin, organisation._id, {
      email: guest.email,
      role: "AGENT",
      language: "fr",
    });
    return { organisation, token, member };
  }

  test("activates the member for the invited account and repeating it is harmless", async () => {
    const [admin, guest] = [await viewerAt(1), await viewerAt(2)];
    const { organisation, token } = await invited(admin, guest);
    const first = await members.accept(guest, token);
    expect(first.member).toMatchObject({
      status: "ACTIVE",
      accountId: guest.id,
    });
    expect(first.organisation._id.equals(organisation._id)).toBe(true);
    const again = await members.accept(guest, token);
    expect(again.member._id.equals(first.member._id)).toBe(true);
  });

  test("another account, an expired or a forged token are refused alike", async () => {
    const [admin, guest, stranger] = [
      await viewerAt(1),
      await viewerAt(2),
      await viewerAt(3),
    ];
    const { token } = await invited(admin, guest);
    const code = (promise: Promise<unknown>) =>
      refusal(promise).then((e) => e.extensions["code"]);
    expect(await code(members.accept(stranger, token))).toBe(
      "organisations.errors.invitation-invalid",
    );
    expect(await code(members.accept(guest, `${token}x`))).toBe(
      "organisations.errors.invitation-invalid",
    );
    expect(await code(members.accept(guest, "nope"))).toBe(
      "organisations.errors.invitation-invalid",
    );
    kit.clock.advance(8 * 24 * 3600 * 1000);
    const late = new MembersService(
      mongo,
      new OrganisationRelations(kit.auth),
      () => new Date(kit.clock.now()),
      { send: () => {} },
    );
    expect(await code(late.accept(guest, token))).toBe(
      "organisations.errors.invitation-invalid",
    );
  });

  test("an accepted token cannot be taken by another account", async () => {
    const [admin, guest, stranger] = [
      await viewerAt(1),
      await viewerAt(2),
      await viewerAt(3),
    ];
    const { token } = await invited(admin, guest);
    await members.accept(guest, token);
    const error = await refusal(members.accept(stranger, token));
    expect(error.extensions["code"]).toBe(
      "organisations.errors.invitation-invalid",
    );
  });

  test("an unverified e-mail is refused, a verified one accepted, whatever the case", async () => {
    const admin = await viewerAt(1);
    const organisation = await organisationOf("mairie", admin);
    const guest = await unverifiedAt(2);
    const { token } = await members.invite(admin, organisation._id, {
      email: guest.email.toUpperCase(),
      role: "AGENT",
      language: "fr",
    });
    const refused = await refusal(members.accept(guest, token));
    expect(refused.extensions["code"]).toBe(
      "organisations.errors.invitation-invalid",
    );
    const proved = { ...guest, emailVerified: true };
    expect((await members.accept(proved, token)).member.status).toBe("ACTIVE");
  });

  test("an account already active in the organisation cannot accept a second invitation", async () => {
    const [admin, guest] = [await viewerAt(1), await viewerAt(2)];
    const organisation = await organisationOf("mairie", admin);
    const first = await members.invite(admin, organisation._id, {
      email: guest.email,
      role: "AGENT",
      language: "fr",
    });
    await members.accept(guest, first.token);
    const second = await members.invite(admin, organisation._id, {
      email: "second@rouvix.test",
      role: "AGENT",
      language: "fr",
    });
    // The same account, reached through another proved address.
    const sameAccount = { ...guest, email: "second@rouvix.test" };
    const refused = await refusal(members.accept(sameAccount, second.token));
    expect(refused.extensions["code"]).toBe(
      "organisations.errors.invitation-invalid",
    );
  });

  test("a profile phone equal to a legacy invitation's number never counts, the proved one does", async () => {
    const admin = await viewerAt(1);
    const organisation = await organisationOf("mairie", admin);
    const number = fakeE164(5);
    const invitation = newInvitation(
      organisation._id,
      new Date(kit.clock.now()),
    );
    await scoped(mongo.db.members, organisation._id).create({
      phone: number,
      status: "INVITED",
      role: "AGENT",
      invitedBy: admin.id,
      tokenHash: invitation.tokenHash,
      expiresAt: invitation.expiresAt,
    });
    // A verified account that only typed the number on its profile.
    const typed = await kit.auth.accounts.upsertFromClaims(
      crypto.randomUUID(),
      { email: "typed@rouvix.test", locale: "fr" },
    );
    const squatter = viewerOf(
      (await kit.auth.accounts.update(typed, {
        contactPhone: number,
        countryCode: "CM",
        emailVerified: true,
      })) as never,
      cameroon,
    );
    expect(squatter.phone).toBe(number);
    expect(squatter.provenPhone).toBeNull();
    const refused = await refusal(members.accept(squatter, invitation.token));
    expect(refused.extensions["code"]).toBe(
      "organisations.errors.invitation-invalid",
    );
    // The account janus proved the number for takes it.
    const holder = viewerOf(
      (await accountOf(kit, number, "Holder", false)) as never,
      cameroon,
    );
    expect(holder.provenPhone).toBe(number);
    expect((await members.accept(holder, invitation.token)).member.status).toBe(
      "ACTIVE",
    );
  });
});
