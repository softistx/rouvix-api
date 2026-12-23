import { beforeEach, describe, expect, test } from "bun:test";
import { type AuthApp, authApp } from "~/auth";
import { codeOf } from "~/codes";
import { clearDatabase } from "~/db";
import { accountOf, fakeE164, fakeEmail, signedIn } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { memoryThrottle } from "~/throttle";

// Through the REAL janus: the sessions are opened by janus's own
// `signInProven` (test/fixtures.ts), the guards read its relations.

const CREATE_ORGANISATION_MUTATION = graphql(`
  mutation CreateOrganisation($input: CreateOrganisationInput!) {
    createOrganisation(input: $input) {
      id
      slug
      name
      kind
      verifiedAt
    }
  }
`);

const INVITE_MEMBER_MUTATION = graphql(`
  mutation InviteMember($slug: String!, $email: EmailAddress!, $role: OrganisationRole!) {
    inviteMember(slug: $slug, email: $email, role: $role) {
      token
      member {
        id
        role
        status
        emailMasked
        phoneMasked
      }
    }
  }
`);

const ACCEPT_MEMBERSHIP_MUTATION = graphql(`
  mutation AcceptMembership($token: String!) {
    acceptMembership(token: $token) {
      role
      organisation {
        slug
      }
    }
  }
`);

const SET_MEMBER_ROLE_MUTATION = graphql(`
  mutation SetMemberRole($slug: String!, $memberId: ID!, $role: OrganisationRole!) {
    setMemberRole(slug: $slug, memberId: $memberId, role: $role) {
      id
      role
    }
  }
`);

const REMOVE_MEMBER_MUTATION = graphql(`
  mutation RemoveMember($slug: String!, $memberId: ID!) {
    removeMember(slug: $slug, memberId: $memberId)
  }
`);

const ORGANISATION_QUERY = graphql(`
  query OrganisationBySlug($slug: String!) {
    organisation(slug: $slug) {
      id
      slug
    }
  }
`);

const ORGANISATION_MEMBERS_QUERY = graphql(`
  query OrganisationMembers($slug: String!, $first: Int) {
    organisationMembers(slug: $slug, first: $first) {
      totalCount
      edges {
        node {
          id
          role
          status
          phoneMasked
        }
      }
    }
  }
`);

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  kit = authApp();
});

const input = (slug: string) => ({
  name: `Mairie ${slug}`,
  kind: "TOWN_HALL" as const,
  slug,
  city: "Douala",
});

// An organisation `slug` made by its first admin, signed in.
async function organisationOf(slug: string, phone: string) {
  const admin = await signedIn(kit, { phone, name: `Admin ${slug}` });
  const made = await kit
    .client(admin.token)
    .query(CREATE_ORGANISATION_MUTATION, { variables: { input: input(slug) } });
  expect(made.errors).toBeUndefined();
  return admin;
}

// A person invited to `slug` by `admin`, who signs in and accepts.
async function invitedAs(
  admin: { token: string },
  slug: string,
  phone: string,
  role: "AGENT" | "ADMIN",
) {
  const person = await signedIn(kit, { phone, name: "Invited" });
  const invited = await kit.client(admin.token).query(INVITE_MEMBER_MUTATION, {
    variables: { slug, email: fakeEmail(phone), role },
  });
  const token = invited.data?.inviteMember.token as string;
  const accepted = await kit
    .client(person.token)
    .query(ACCEPT_MEMBERSHIP_MUTATION, { variables: { token } });
  expect(accepted.errors).toBeUndefined();
  return {
    ...person,
    memberId: invited.data?.inviteMember.member.id as string,
  };
}

describe("the last administrator", () => {
  test("cannot be removed or demoted, until another one exists", async () => {
    const admin = await organisationOf("mairie-douala", fakeE164(1));
    const as = kit.client(admin.token);
    const members = await as.query(ORGANISATION_MEMBERS_QUERY, {
      variables: { slug: "mairie-douala" },
    });
    const own = members.data?.organisationMembers.edges[0]?.node.id as string;
    const slug = "mairie-douala";

    const removal = await as.query(REMOVE_MEMBER_MUTATION, {
      variables: { slug, memberId: own },
    });
    expect(codeOf(removal)).toBe("organisations.errors.last-admin");
    const demotion = await as.query(SET_MEMBER_ROLE_MUTATION, {
      variables: { slug, memberId: own, role: "AGENT" },
    });
    expect(codeOf(demotion)).toBe("organisations.errors.last-admin");

    const second = await invitedAs(admin, slug, fakeE164(2), "ADMIN");
    const demoted = await as.query(SET_MEMBER_ROLE_MUTATION, {
      variables: { slug, memberId: own, role: "AGENT" },
    });
    expect(demoted.errors).toBeUndefined();
    // The demoted admin is an agent now: refused an admin operation.
    const refused = await as.query(INVITE_MEMBER_MUTATION, {
      variables: { slug, email: fakeEmail(fakeE164(3)), role: "AGENT" },
    });
    expect(codeOf(refused)).toBe("auth.errors.forbidden");
    // The new admin is the last one now.
    const lastOne = await kit
      .client(second.token)
      .query(REMOVE_MEMBER_MUTATION, {
        variables: { slug, memberId: second.memberId },
      });
    expect(codeOf(lastOne)).toBe("organisations.errors.last-admin");
  });

  test("a removed member loses access at once", async () => {
    const admin = await organisationOf("mairie-douala", fakeE164(1));
    const agent = await invitedAs(admin, "mairie-douala", fakeE164(2), "AGENT");
    const removed = await kit
      .client(admin.token)
      .query(REMOVE_MEMBER_MUTATION, {
        variables: { slug: "mairie-douala", memberId: agent.memberId },
      });
    expect(removed.data?.removeMember).toBe(agent.memberId);
    const read = await kit
      .client(agent.token)
      .query(ORGANISATION_QUERY, { variables: { slug: "mairie-douala" } });
    expect(codeOf(read)).toBe("organisations.errors.organisation-not-found");
  });
});

describe("e-mail addresses and phone numbers are masked", () => {
  test("no member read returns a whole address or number, to an administrator either", async () => {
    const admin = await organisationOf("mairie-douala", fakeE164(1));
    await invitedAs(admin, "mairie-douala", fakeE164(2), "AGENT");
    const raw = await kit.app.fetch(
      new Request("http://localhost/graphql", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-rouvix-client": "spec",
          authorization: `Bearer ${admin.token}`,
        },
        body: JSON.stringify({
          query:
            '{ organisationMembers(slug: "mairie-douala") { edges { node { emailMasked phoneMasked role status } } } }',
        }),
      }),
    );
    const text = await raw.text();
    expect(text).toContain("emailMasked");
    expect(text).not.toContain(fakeEmail(fakeE164(2)));
    expect(text).not.toContain(fakeEmail(fakeE164(1)));
    expect(text).toContain("@rouvix.test");
    expect(text).not.toContain("600000001");
    expect(text).not.toContain("600000002");
    expect(text).not.toContain("6 00 00 00");
  });
});

describe("a suspended account", () => {
  test("passes no guard", async () => {
    const admin = await organisationOf("mairie-douala", fakeE164(1));
    const account = await accountOf(kit, fakeE164(1));
    if (account === null) throw new Error("no account");
    await kit.auth.accounts.update(account, {
      suspendedAt: new Date(),
    });
    const as = kit.client(admin.token);
    const created = await as.query(CREATE_ORGANISATION_MUTATION, {
      variables: { input: input("another") },
    });
    expect(codeOf(created)).toBe("accounts.errors.suspended");
    expect(created.status).toBe(403);
    const read = await as.query(ORGANISATION_QUERY, {
      variables: { slug: "mairie-douala" },
    });
    expect(codeOf(read)).toBe("accounts.errors.suspended");
    const members = await as.query(ORGANISATION_MEMBERS_QUERY, {
      variables: { slug: "mairie-douala" },
    });
    expect(codeOf(members)).toBe("accounts.errors.suspended");
  });
});

describe("the invitation mail", () => {
  const invite = (token: string, language?: string) =>
    kit.client(token, language).query(INVITE_MEMBER_MUTATION, {
      variables: {
        slug: "mairie-douala",
        email: fakeEmail(fakeE164(2)),
        role: "AGENT",
      },
    });

  test("is sent to the invited address, in the request's language", async () => {
    const admin = await organisationOf("mairie-douala", fakeE164(1));
    const invited = await invite(admin.token, "en");
    expect(invited.errors).toBeUndefined();
    await kit.auth.background.settled();
    expect(kit.mailer.sent).toHaveLength(1);
    const sent = JSON.stringify(kit.mailer.sent[0]);
    expect(sent).toContain(fakeEmail(fakeE164(2)));
    expect(sent).toContain("Invitation to join Mairie mairie-douala");
    expect(sent).toContain("Admin mairie-douala invites you");
    expect(sent).toContain(
      `/organisations/join?code=${encodeURIComponent(invited.data?.inviteMember.token as string)}`,
    );
  });

  test("failing does not fail the invitation", async () => {
    const admin = await organisationOf("mairie-douala", fakeE164(1));
    kit.mailer.failNext();
    const invited = await invite(admin.token);
    expect(invited.errors).toBeUndefined();
    expect(invited.data?.inviteMember.token).toBeString();
    await kit.auth.background.settled();
    expect(kit.mailer.sent).toEqual([]);
  });

  test("past the account's budget, the invitation is refused and nothing is mailed", async () => {
    kit = authApp({ throttle: memoryThrottle(1) });
    const admin = await organisationOf("mairie-douala", fakeE164(1));
    expect((await invite(admin.token)).errors).toBeUndefined();
    const refused = await invite(admin.token);
    expect(codeOf(refused)).toBe("throttle.errors.too-many");
    expect(refused.status).toBe(429);
    await kit.auth.background.settled();
    expect(kit.mailer.sent).toHaveLength(1);
  });
});
