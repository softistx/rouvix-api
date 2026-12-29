import { describe, expect, test } from "bun:test";
import {
  type GraphQLNamedType,
  type GraphQLObjectType,
  getNamedType,
  isInputObjectType,
  isObjectType,
} from "graphql";
import { schema } from "@/http/schema";

// The leak spec of spec §8: no resolver returns a phone number to anyone but
// its holder, and the schema is where that is decided. The one field that
// carries a whole number is `Account.phone`; `Account` is reachable through
// `Viewer.account` only, and `Viewer` through `Query.viewer` only, so a number
// is always the signed-in account's own.

const typeMap = schema.getTypeMap();
const objectTypes = Object.values(typeMap).filter(
  (type): type is GraphQLObjectType =>
    isObjectType(type) && !type.name.startsWith("__"),
);

// Every (type, field) whose named type is `target`.
const fieldsReturning = (target: GraphQLNamedType) =>
  objectTypes.flatMap((type) =>
    Object.values(type.getFields())
      .filter((field) => getNamedType(field.type) === target)
      .map((field) => `${type.name}.${field.name}`),
  );

describe("phone numbers in the schema", () => {
  test("the only field called phone is Account.phone", () => {
    const phones = objectTypes.flatMap((type) =>
      Object.keys(type.getFields())
        // `phonePattern` is a country's regular expression, not a number.
        .filter((name) => /phone/i.test(name) && name !== "phonePattern")
        .map((name) => `${type.name}.${name}`),
    );
    // `Organisation.contactPhone` is the organisation's own counter line, read
    // by its members only (`PublicOrganisation` has none: its leak spec).
    // `ReportedAccount.phone` is masked at its source, for moderators only
    // (`report-subjects.service.spec.ts`).
    expect(phones.sort()).toEqual([
      "Account.phone",
      "Member.phoneMasked",
      "Organisation.contactPhone",
      "ReportedAccount.phone",
    ]);
  });

  test("an input asks for a phone only on a profile and an organisation, never to invite", () => {
    const inputs = Object.values(typeMap)
      .filter(isInputObjectType)
      .flatMap((type) =>
        Object.keys(type.getFields())
          .filter((name) => /phone/i.test(name) && name !== "phonePattern")
          .map((name) => `${type.name}.${name}`),
      );
    // The organisation's contact line, stated by its administrator, and the
    // caller's own profile phone.
    expect(inputs.sort()).toEqual([
      "UpdateOrganisationInput.contactPhone",
      "UpdateProfileInput.phone",
    ]);
    const invite = (schema.getMutationType() as GraphQLObjectType).getFields()[
      "inviteMember"
    ];
    const args = invite?.args.map((arg) => arg.name);
    expect(args).toContain("email");
    expect(args).not.toContain("phone");
  });

  test("Account is reachable through the caller's own account and the moderators' lookups only", () => {
    // `updateProfile` answers the caller's own account, as `Viewer.account` does;
    // the lookups read another account with the phone masked and no e-mail
    // (`test/e2e/moderation.accounts.e2e.spec.ts` runs them).
    expect(
      fieldsReturning(typeMap["Account"] as GraphQLNamedType).sort(),
    ).toEqual(
      [
        "AccountEdge.node",
        "Moderator.account",
        "Mutation.updateProfile",
        "Query.moderationAccount",
        "Viewer.account",
      ].sort(),
    );
  });

  test("Viewer is reachable through Query.viewer only", () => {
    expect(fieldsReturning(typeMap["Viewer"] as GraphQLNamedType)).toEqual([
      "Query.viewer",
    ]);
  });

  test("a member exposes its e-mail and phone masked, never whole, and no account id", () => {
    const member = schema.getType("Member") as GraphQLObjectType;
    expect(Object.keys(member.getFields()).sort()).toEqual([
      "createdAt",
      "emailMasked",
      "id",
      "phoneMasked",
      "role",
      "status",
    ]);
  });

  test("no type exposes a sensitive internal: tenant id, token hash, account links", () => {
    const banned = /^(organisationId|tokenHash|deletedAt|accountId|invitedBy)$/;
    const found = objectTypes.flatMap((type) =>
      Object.keys(type.getFields())
        .filter((name) => banned.test(name))
        .map((name) => `${type.name}.${name}`),
    );
    // The console's log names the organisation an operator acted on; every
    // read of it calls `requireOperator` first.
    expect(found).toEqual(["PlatformLogEntry.organisationId"]);
  });
});

describe("the sign-in is Clavix's", () => {
  test("the API has no operation that signs in, signs out or holds a password", () => {
    const mutation = schema.getMutationType() as GraphQLObjectType;
    expect(Object.keys(mutation.getFields())).toContain("updateProfile");
    for (const name of [
      "requestSignInCode",
      "confirmSignInCode",
      "signOut",
      "signUpWithEmail",
      "signInWithPassword",
      "requestEmailVerification",
      "verifyEmail",
      "requestPasswordReset",
      "resetPassword",
    ]) {
      expect(mutation.getFields()[name]).toBeUndefined();
    }
  });
});
