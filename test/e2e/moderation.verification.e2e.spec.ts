import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { PLATFORM } from "@/auth/access";
import { mongo } from "@/config/db";
import { type AuthApp, authApp } from "~/auth";
import { codeOf } from "~/codes";
import { clearDatabase, resetConfig } from "~/db";
import { fakeE164, signedIn } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { listingsAs } from "~/listings";
import { registerOf } from "~/register";

// The moderators' decision on a verification request, the platform admin's
// moderators and the audit log (spec §5.13).

const REQUESTS_QUERY = graphql(`
  query ModerationRequests {
    verificationRequests { totalCount edges { node { id slug documentKeys } } }
  }
`);
const GRANT_MUTATION = graphql(`
  mutation GrantVerification($organisationId: ID!) {
    grantVerification(organisationId: $organisationId)
  }
`);
const REJECT_MUTATION = graphql(`
  mutation RejectVerification($organisationId: ID!, $reason: String) {
    rejectVerification(organisationId: $organisationId, reason: $reason)
  }
`);
const REVOKE_MUTATION = graphql(`
  mutation RevokeVerification($organisationId: ID!, $reason: String!) {
    revokeVerification(organisationId: $organisationId, reason: $reason)
  }
`);
const ADD_MODERATOR_MUTATION = graphql(`
  mutation AddModerator($accountId: ID!) { addModerator(accountId: $accountId) }
`);
const REMOVE_MODERATOR_MUTATION = graphql(`
  mutation RemoveModerator($accountId: ID!) { removeModerator(accountId: $accountId) }
`);
const MODERATORS_QUERY = graphql(`
  query ModerationModerators { moderators { id } }
`);
const AUDIT_QUERY = graphql(`
  query VerificationAuditLog {
    auditLog { edges { node { actorId action targetType targetId } } }
  }
`);

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});
afterEach(async () => {
  await kit.auth.background.settled();
});

async function staff(n: number, role: "moderators" | "admins") {
  const person = await signedIn(kit, { phone: fakeE164(n) });
  await kit.auth.permissions.grant(PLATFORM, role, {
    type: "user",
    id: person.account.id,
  });
  return person;
}

async function requested(slug: string, first = 20) {
  const { organisation } = await registerOf(kit, slug, first);
  await mongo.db.organisations.raw.updateOne(
    { _id: organisation._id },
    {
      $set: {
        verificationStatus: "REQUESTED",
        verificationRequestedAt: new Date(),
        verificationDocuments: [{ key: crypto.randomUUID() }],
      },
    },
  );
  return organisation._id.toHexString();
}

const statusOf = async (id: string) =>
  (await mongo.db.organisations.findById(id))?.verificationStatus;

describe("the verification queue", () => {
  test("a moderator reads the requests and grants one; a second decision is refused", async () => {
    const id = await requested("poste-douala");
    const mod = await staff(9, "moderators");
    const queue = await kit.client(mod.token).query(REQUESTS_QUERY);
    expect(
      queue.data?.verificationRequests.edges.map((e) => e.node),
    ).toMatchObject([
      {
        organisationId: id,
        slug: "poste-douala",
        documentKeys: [expect.any(String)],
      },
    ]);
    const granted = await kit.client(mod.token).query(GRANT_MUTATION, {
      variables: { organisationId: id },
    });
    expect(granted.data?.grantVerification).toBe(true);
    expect(await statusOf(id)).toBe("VERIFIED");
    const again = await kit.client(mod.token).query(GRANT_MUTATION, {
      variables: { organisationId: id },
    });
    expect(codeOf(again)).toBe(
      "organisations.errors.verification-not-requested",
    );
  });

  test("a plain account and a visitor read and decide nothing", async () => {
    const id = await requested("poste-douala");
    const plain = await listingsAs(kit, 5);
    expect(codeOf(await kit.client(plain.token).query(REQUESTS_QUERY))).toBe(
      "auth.errors.forbidden",
    );
    expect(codeOf(await kit.client().query(REQUESTS_QUERY))).toBe(
      "auth.errors.unauthenticated",
    );
    const refused = await kit.client(plain.token).query(GRANT_MUTATION, {
      variables: { organisationId: id },
    });
    expect(codeOf(refused)).toBe("auth.errors.forbidden");
    expect(await statusOf(id)).toBe("REQUESTED");
  });

  test("rejecting and revoking take the partner place away; revoking needs the badge", async () => {
    const id = await requested("poste-douala");
    const mod = await staff(9, "moderators");
    const early = await kit.client(mod.token).query(REVOKE_MUTATION, {
      variables: { organisationId: id, reason: "Test" },
    });
    expect(codeOf(early)).toBe(
      "organisations.errors.verification-not-verified",
    );
    const rejected = await kit.client(mod.token).query(REJECT_MUTATION, {
      variables: { organisationId: id, reason: "Pièces illisibles" },
    });
    expect(rejected.data?.rejectVerification).toBe(true);
    expect(await statusOf(id)).toBe("REJECTED");
    expect((await mongo.db.organisations.findById(id))?.isSafePlace).toBe(
      false,
    );

    const second = await requested("mairie-bonamoussadi", 30);
    await kit
      .client(mod.token)
      .query(GRANT_MUTATION, { variables: { organisationId: second } });
    await mongo.db.organisations.raw.updateOne(
      { slug: "mairie-bonamoussadi" },
      { $set: { isSafePlace: true } },
    );
    const revoked = await kit.client(mod.token).query(REVOKE_MUTATION, {
      variables: { organisationId: second, reason: "Fausse pièce" },
    });
    expect(revoked.data?.revokeVerification).toBe(true);
    expect(await statusOf(second)).toBe("REJECTED");
    const after = await mongo.db.organisations.findById(second);
    expect(after?.isSafePlace).toBe(false);
    expect(after?.verifiedAt).toBeNull();
  });

  test("each decision is in the audit log, which a plain account cannot read", async () => {
    const id = await requested("poste-douala");
    const mod = await staff(9, "moderators");
    await kit
      .client(mod.token)
      .query(GRANT_MUTATION, { variables: { organisationId: id } });
    const log = await kit.client(mod.token).query(AUDIT_QUERY);
    expect(log.data?.auditLog.edges.map((e) => e.node)).toContainEqual({
      actorId: mod.account.id,
      action: "organisation.grant",
      targetType: "organisation",
      targetId: id,
    });
    const plain = await listingsAs(kit, 5);
    expect(codeOf(await kit.client(plain.token).query(AUDIT_QUERY))).toBe(
      "auth.errors.forbidden",
    );
  });
});

describe("the platform admin names moderators", () => {
  test("adds one, who then moderates, and removes them again; idempotent; admin only", async () => {
    const owner = await staff(1, "admins");
    const person = await listingsAs(kit, 6);
    const asPlain = await kit.client(person.token).query(REQUESTS_QUERY);
    expect(codeOf(asPlain)).toBe("auth.errors.forbidden");
    for (const _ of [1, 2]) {
      const added = await kit
        .client(owner.token)
        .query(ADD_MODERATOR_MUTATION, {
          variables: { accountId: person.viewer.id },
        });
      expect(added.data?.addModerator).toBe(true);
    }
    const named = await kit.client(owner.token).query(MODERATORS_QUERY);
    expect(named.data?.moderators).toEqual([{ id: person.viewer.id }]);
    expect(
      (await kit.client(person.token).query(REQUESTS_QUERY)).errors,
    ).toBeUndefined();
    const notAdmin = await kit.client(person.token).query(MODERATORS_QUERY);
    expect(codeOf(notAdmin)).toBe("auth.errors.forbidden");
    await kit.client(owner.token).query(REMOVE_MODERATOR_MUTATION, {
      variables: { accountId: person.viewer.id },
    });
    expect(codeOf(await kit.client(person.token).query(REQUESTS_QUERY))).toBe(
      "auth.errors.forbidden",
    );
    const unknown = await kit
      .client(owner.token)
      .query(ADD_MODERATOR_MUTATION, {
        variables: { accountId: "no-such-account" },
      });
    expect(codeOf(unknown)).toBe("moderation.errors.account-not-found");
  });
});
