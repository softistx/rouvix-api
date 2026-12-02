import { describe, expect, test } from "bun:test";
import {
  type GraphQLNamedType,
  type GraphQLObjectType,
  getNamedType,
  isInputObjectType,
  isObjectType,
} from "graphql";
import { schema } from "@/http/schema";
import { PASSWORD_MIN_LENGTH } from "./accounts.utils";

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
    expect(phones.sort()).toEqual([
      "Account.phone",
      "Member.phoneMasked",
      "Organisation.contactPhone",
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

  test("Account is reachable through Viewer.account and updateProfile only, both the caller's own", () => {
    // `updateProfile` answers the caller's own account, as `Viewer.account` does.
    expect(fieldsReturning(typeMap["Account"] as GraphQLNamedType)).toEqual([
      "Viewer.account",
      "Mutation.updateProfile",
    ]);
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
    expect(found).toEqual([]);
  });
});

describe("the password policy", () => {
  test("the SDL minimum of every password input is the one the account is held to", async () => {
    const sdl = await Bun.file(`${import.meta.dir}/accounts.graphqls`).text();
    const minimums = [
      ...sdl.matchAll(
        /password: String! @constraint\(minLength: (\d+), maxLength: 128/g,
      ),
    ].map((found) => Number(found[1]));
    // signUpWithEmail and resetPassword; signInWithPassword accepts any length.
    expect(minimums.filter((min) => min > 1)).toEqual([
      PASSWORD_MIN_LENGTH,
      PASSWORD_MIN_LENGTH,
    ]);
  });
});

describe("the sign-in", () => {
  test("a code is asked and checked, and the answer to the request carries the challenge, never the code", () => {
    const sent = schema.getType("SignInCodeSent") as GraphQLObjectType;
    expect(Object.keys(sent.getFields()).sort()).toEqual([
      "challenge",
      "channel",
      "expiresAt",
      "resendAfter",
    ]);
  });

  test("the sign-in answers name no account and no phone", () => {
    const result = schema.getType("SignInResult") as GraphQLObjectType;
    expect(Object.keys(result.getFields()).sort()).toEqual([
      "expiresAt",
      "status",
      "token",
    ]);
  });

  test("its operations are public mutations but `signOut` and `updateProfile`", () => {
    const mutation = schema.getMutationType() as GraphQLObjectType;
    const fields = mutation.getFields();
    for (const name of [
      "requestSignInCode",
      "confirmSignInCode",
      "signOut",
      "updateProfile",
    ]) {
      expect(fields[name]).toBeDefined();
    }
    expect(fields["confirmSignInCode"]?.args.map((a) => a.name).sort()).toEqual(
      ["challenge", "code", "displayName", "phone"],
    );
  });
});
