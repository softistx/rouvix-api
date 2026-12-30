import { describe, expect, test } from "bun:test";
import {
  type GraphQLNamedType,
  type GraphQLObjectType,
  getNamedType,
  isObjectType,
} from "graphql";
import { schema } from "@/http/schema";

// The console's view of an organisation is fixed here: a field added to it, or
// a type it comes to reach, fails until it is reviewed. It shows no member, no
// contact, nothing of the register, of a claim or of a document.

const reachable = (root: string) => {
  const seen = new Map<string, GraphQLObjectType>();
  const walk = (type: GraphQLNamedType) => {
    if (!isObjectType(type) || seen.has(type.name)) return;
    seen.set(type.name, type);
    for (const field of Object.values(type.getFields()))
      walk(getNamedType(field.type));
  };
  walk(schema.getType(root) as GraphQLNamedType);
  return seen;
};

const fieldsOf = (name: string) =>
  Object.keys((schema.getType(name) as GraphQLObjectType).getFields()).sort();

describe("what an operator reaches of an organisation", () => {
  test("PlatformOrganisation has exactly these fields", () => {
    expect(fieldsOf("PlatformOrganisation")).toEqual([
      "city",
      "countryCode",
      "createdAt",
      "firstAdminInvitation",
      "id",
      "kind",
      "memberCount",
      "name",
      "plan",
      "quotas",
      "registerEntryCount",
      "slug",
      "status",
      "suspendedAt",
      "verificationStatus",
    ]);
    expect(fieldsOf("PlatformFirstAdminInvitation")).toEqual([
      "expired",
      "expiresAt",
    ]);
    expect(fieldsOf("PlatformOrganisationRef")).toEqual(["id", "name", "slug"]);
  });

  test("it reaches the quotas and the awaited invitation, nothing else", () => {
    expect([...reachable("PlatformOrganisation").keys()].sort()).toEqual([
      "OrganisationQuotas",
      "PlatformFirstAdminInvitation",
      "PlatformOrganisation",
    ]);
  });

  test("the log reaches operators and names, no organisation's content", () => {
    expect([...reachable("PlatformLogPage").keys()].sort()).toEqual([
      "Operator",
      "PlatformLogEntry",
      "PlatformLogPage",
      "PlatformLogTarget",
      "PlatformOrganisationRef",
    ]);
  });
});
