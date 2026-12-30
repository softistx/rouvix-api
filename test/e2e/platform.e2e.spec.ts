import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { GraphQLObjectType } from "graphql";
import { PLATFORM } from "@/auth/access";
import { schema } from "@/http/schema";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase, resetConfig } from "~/db";
import { fakeE164, fakeEmail, signedIn } from "~/fixtures";
import { listingsAs } from "~/listings";
import { ask, operatorOf, taken } from "~/platform";
import { registerOf } from "~/register";

// The platform console through GraphQL: who reaches it, what each role may do,
// and that running the platform gives nothing inside an organisation.

const ID = "000000000000000000000000";
const OPERATION = {
  operators: "query { operators { id } }",
  operatorInvitations: "query { operatorInvitations { id } }",
  platformLog: "query { platformLog { nextCursor } }",
  platformOrganisations: "query { platformOrganisations { totalCount } }",
  platformOrganisation: `query { platformOrganisation(id: "${ID}") { id } }`,
  inviteOperator: `mutation { inviteOperator(email: "new@rouvix.test", role: VIEWER) { id } }`,
  resendOperatorInvitation: `mutation { resendOperatorInvitation(id: "${ID}") { id } }`,
  revokeOperatorInvitation: `mutation { revokeOperatorInvitation(id: "${ID}") }`,
  changeOperatorRole: `mutation { changeOperatorRole(id: "${ID}", role: ADMIN) { id } }`,
  revokeOperator: `mutation { revokeOperator(id: "${ID}") }`,
  createPlatformOrganisation: `mutation { createPlatformOrganisation(input: { name: "Mairie neuve", kind: TOWN_HALL, slug: "mairie-neuve", city: "Douala", countryCode: "CM", adminEmail: "admin@rouvix.test" }) { id } }`,
  resendPlatformOrganisationInvitation: `mutation { resendPlatformOrganisationInvitation(id: "${ID}") { id } }`,
  suspendOrganisation: `mutation { suspendOrganisation(id: "${ID}") { id } }`,
  restoreOrganisation: `mutation { restoreOrganisation(id: "${ID}") { id } }`,
  setOrganisationPlan: `mutation { setOrganisationPlan(id: "${ID}", plan: PRO) { id } }`,
  setOrganisationQuotas: `mutation { setOrganisationQuotas(id: "${ID}", quotas: {}) { id } }`,
};
type Name = keyof typeof OPERATION;

// Open to an account that is no operator: it reads its own role, or accepts.
const OPEN = ["operatorRole", "acceptOperatorInvitation"];
// What only reads.
const READS = [
  "operators",
  "operatorInvitations",
  "platformLog",
  "platformOrganisations",
  "platformOrganisation",
];
// What changes the operators: an owner's only.
const MANAGE = [
  "inviteOperator",
  "resendOperatorInvitation",
  "revokeOperatorInvitation",
  "changeOperatorRole",
  "revokeOperator",
];

const code = async (token: string | null, name: Name) =>
  (await ask(kit, token, OPERATION[name])).code;

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});
afterEach(async () => {
  await kit.auth.background.settled();
});

const tokenOf = () =>
  decodeURIComponent(
    /accept#([^\s"<]+)/.exec(kit.mailer.sent.at(-1)?.text ?? "")?.[1] ?? "",
  );

describe("who reaches the console", () => {
  test("the sweep names every platform field of the schema", () => {
    const named = [schema.getQueryType(), schema.getMutationType()].flatMap(
      (type) =>
        Object.values((type as GraphQLObjectType).getFields())
          .filter((field) =>
            field.astNode?.loc?.source.body.includes("enum OperatorRole"),
          )
          .map((field) => field.name),
    );
    const known = [...Object.keys(OPERATION), ...OPEN];
    expect(named.filter((name) => !known.includes(name))).toEqual([]);
  });

  test("an account that is no operator finds none of it", async () => {
    const { admin } = await registerOf(kit, "mairie-douala");
    // The platform's `admins` and moderators are no operators.
    for (const role of ["admins", "moderators"]) {
      await kit.auth.permissions.grant(PLATFORM, role as "admins", {
        type: "user",
        id: admin.account.id,
      });
    }
    for (const name of Object.keys(OPERATION) as Name[]) {
      expect([name, await code(admin.token, name)]).toEqual([
        name,
        "platform.errors.not-found",
      ]);
      expect([name, await code(null, name)]).toEqual([
        name,
        "auth.errors.unauthenticated",
      ]);
    }
    const role = await ask(kit, admin.token, "query { operatorRole }");
    expect(role).toMatchObject({ data: { operatorRole: null } });
  });

  test("a viewer reads, an admin runs organisations, an owner manages", async () => {
    const viewer = await operatorOf(kit, 1, "viewer");
    const admin = await operatorOf(kit, 2, "admin");
    for (const name of READS as Name[]) {
      if (name === "platformOrganisation") continue;
      expect([name, await code(viewer.token, name)]).toEqual([name, undefined]);
    }
    for (const name of Object.keys(OPERATION) as Name[]) {
      if (READS.includes(name)) continue;
      expect([name, await code(viewer.token, name)]).toEqual([
        name,
        "platform.errors.forbidden",
      ]);
    }
    for (const name of MANAGE as Name[]) {
      expect([name, await code(admin.token, name)]).toEqual([
        name,
        "platform.errors.forbidden",
      ]);
    }
    expect(await code(admin.token, "createPlatformOrganisation")).toBe(
      undefined,
    );
  });

  test("an operator with no membership is a stranger to an organisation", async () => {
    await registerOf(kit, "mairie-douala");
    const owner = await operatorOf(kit, 7, "owner");
    const stranger = await listingsAs(kit, 9);
    const read = `query { organisationMembers(slug: "mairie-douala") { totalCount } }`;
    const as = async (token: string) => (await ask(kit, token, read)).code;
    expect(await as(stranger.token)).toBeDefined();
    expect(await as(owner.token)).toBe(await as(stranger.token));
  });
});

describe("the operators", () => {
  const invite = `mutation { inviteOperator(email: "${fakeEmail(fakeE164(5))}", role: ADMIN) { id status } }`;
  const accept = (token: string) =>
    `mutation { acceptOperatorInvitation(token: "${token}") { role isSelf email } }`;

  test("an owner invites, and only the invited address accepts, once", async () => {
    const owner = await operatorOf(kit, 1, "owner");
    const sent = await ask(kit, owner.token, invite);
    expect(sent.code).toBeUndefined();
    await kit.auth.background.settled();
    const token = tokenOf();
    expect(token.length).toBeGreaterThan(20);
    expect(JSON.stringify(sent)).not.toContain(token);

    const other = await signedIn(kit, { phone: fakeE164(6) });
    expect((await ask(kit, other.token, accept(token))).code).toBe(
      "platform.errors.email-mismatch",
    );
    const invited = await signedIn(kit, { phone: fakeE164(5) });
    expect((await ask(kit, invited.token, accept(token))).data).toMatchObject({
      acceptOperatorInvitation: { role: "ADMIN", isSelf: true },
    });
    expect((await ask(kit, invited.token, accept(token))).code).toBeDefined();
    const log = await ask(
      kit,
      owner.token,
      "query { platformLog { items { action actor } } }",
    );
    expect(JSON.stringify(log.data)).not.toContain("@rouvix");
    expect(JSON.stringify(log.data)).toContain("operator.invite");
  });

  test("a change of operators needs a sign-in under ten minutes old", async () => {
    const owner = await operatorOf(kit, 1, "owner");
    kit.clock.advance(11 * 60_000);
    expect((await ask(kit, owner.token, invite)).code).toBe(
      "platform.errors.sign-in-again",
    );
    expect(await code(owner.token, "operators")).toBeUndefined();
  });

  test("the last owner keeps the role", async () => {
    const owner = await operatorOf(kit, 1, "owner");
    const listed = await ask(kit, owner.token, "query { operators { id } }");
    const [{ id }] = taken<[{ id: string }]>(listed, "operators");
    for (const change of [
      `mutation { changeOperatorRole(id: "${id}", role: VIEWER) { id } }`,
      `mutation { revokeOperator(id: "${id}") }`,
    ]) {
      expect((await ask(kit, owner.token, change)).code).toBe(
        "platform.errors.last-owner",
      );
    }
  });
});

describe("the organisations", () => {
  test("an operator creates, suspends, restores and limits one", async () => {
    const admin = await operatorOf(kit, 1, "admin");
    const made = await ask(
      kit,
      admin.token,
      OPERATION.createPlatformOrganisation,
    );
    const { id } = taken<{ id: string }>(made, "createPlatformOrganisation");
    await kit.auth.background.settled();
    expect(kit.mailer.sent.at(-1)?.to).toBeDefined();
    const run = (mutation: string) =>
      ask(
        kit,
        admin.token,
        `mutation { ${mutation} { status plan memberCount quotas { maxMembers maxRegisterEntries } } }`,
      );
    expect((await run(`suspendOrganisation(id: "${id}")`)).data).toMatchObject({
      suspendOrganisation: { status: "SUSPENDED" },
    });
    expect((await run(`suspendOrganisation(id: "${id}")`)).code).toBe(
      "platform.errors.already-suspended",
    );
    expect((await run(`restoreOrganisation(id: "${id}")`)).data).toMatchObject({
      restoreOrganisation: { status: "ACTIVE" },
    });
    expect(
      (await run(`setOrganisationPlan(id: "${id}", plan: ENTERPRISE)`)).data,
    ).toMatchObject({ setOrganisationPlan: { plan: "ENTERPRISE" } });
    expect(
      (
        await run(
          `setOrganisationQuotas(id: "${id}", quotas: { maxMembers: 4 })`,
        )
      ).data,
    ).toMatchObject({
      setOrganisationQuotas: {
        memberCount: 0,
        quotas: { maxMembers: 4, maxRegisterEntries: null },
      },
    });
    const listed = await ask(
      kit,
      admin.token,
      `query { platformOrganisations(filter: { search: "neuve", plan: ENTERPRISE, status: ACTIVE }) { totalCount edges { node { slug } } } }`,
    );
    expect(listed.data).toMatchObject({
      platformOrganisations: {
        totalCount: 1,
        edges: [{ node: { slug: "mairie-neuve" } }],
      },
    });
  });
});

describe("the first administrator's invitation", () => {
  const RESEND = `mutation($id: ID!, $adminEmail: String) { resendPlatformOrganisationInvitation(id: $id, adminEmail: $adminEmail) { firstAdminInvitation { expiresAt expired } } }`;
  const READ = `query($id: ID!) { platformOrganisation(id: $id) { firstAdminInvitation { expired } } }`;
  const ACCEPT = `mutation($token: String!) { acceptMembership(token: $token) { role } }`;
  const mailed = async () => {
    await kit.auth.background.settled();
    const last = kit.mailer.sent.at(-1);
    const code = /join\?code=([^\s"<]+)/.exec(last?.text ?? "")?.[1] ?? "";
    return { to: last?.to, token: decodeURIComponent(code) };
  };

  test("is sent again until an administrator joins, the former link dead", async () => {
    const operator = await operatorOf(kit, 1, "admin");
    const made = await ask(
      kit,
      operator.token,
      OPERATION.createPlatformOrganisation,
    );
    const { id } = taken<{ id: string }>(made, "createPlatformOrganisation");
    const first = await mailed();

    kit.clock.advance(8 * 86_400_000);
    const fresh = await operatorOf(kit, 2, "admin");
    const read = await ask(kit, fresh.token, READ, { id });
    expect(read.data).toMatchObject({
      platformOrganisation: { firstAdminInvitation: { expired: true } },
    });
    const same = await ask(kit, fresh.token, RESEND, { id });
    expect(same.data).toMatchObject({
      resendPlatformOrganisationInvitation: {
        firstAdminInvitation: { expired: false },
      },
    });
    const second = await mailed();
    expect(second.to).toBe(first.to);
    expect(second.token).not.toBe(first.token);

    const adminEmail = fakeEmail(fakeE164(8));
    await ask(kit, fresh.token, RESEND, { id, adminEmail });
    const third = await mailed();
    expect(third.to).toBe(adminEmail);

    const invited = await signedIn(kit, { phone: fakeE164(8) });
    for (const token of [first.token, second.token]) {
      expect((await ask(kit, invited.token, ACCEPT, { token })).code).toBe(
        "organisations.errors.invitation-invalid",
      );
    }
    const accepted = await ask(kit, invited.token, ACCEPT, {
      token: third.token,
    });
    expect(accepted.data).toMatchObject({
      acceptMembership: { role: "ADMIN" },
    });

    expect((await ask(kit, fresh.token, RESEND, { id })).code).toBe(
      "platform.errors.first-admin-joined",
    );
    const after = await ask(kit, fresh.token, READ, { id });
    expect(after.data).toMatchObject({
      platformOrganisation: { firstAdminInvitation: null },
    });
  });
});
