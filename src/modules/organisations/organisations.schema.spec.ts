import { describe, expect, test } from "bun:test";
import {
  type GraphQLNamedType,
  type GraphQLObjectType,
  getNamedType,
  isObjectType,
} from "graphql";
import { schema } from "@/http/schema";

// The leak spec of the public page (spec §5.12, §8): what a visitor reaches
// from `Query.organisationBySlug` is fixed here, so a field added to it, or a
// type it comes to reach, fails until it is reviewed.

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

describe("what a visitor reaches from an organisation's page", () => {
  test("PublicOrganisation has exactly the public fields", () => {
    const type = schema.getType("PublicOrganisation") as GraphQLObjectType;
    expect(Object.keys(type.getFields()).sort()).toEqual([
      "address",
      "city",
      "hours",
      "isSafePlace",
      "items",
      "kind",
      "name",
      "point",
      "slug",
      "verified",
    ]);
  });

  test("it reaches the point, the masked items and nothing of the register or the members", () => {
    expect([...reachable("PublicOrganisation").keys()].sort()).toEqual([
      "GeoPoint",
      "ListingAttributes",
      "OrganisationItemConnection",
      "OrganisationItemEdge",
      "PageInfo",
      "PublicListing",
      "PublicOrganisation",
      "PublicPlace",
    ]);
  });

  test("the counter line is a member's: only Organisation carries a contact", () => {
    const withContact = (field: string) =>
      Object.values(schema.getTypeMap())
        .filter(isObjectType)
        .filter((type) => field in type.getFields())
        .map((type) => type.name);
    expect(withContact("contactPhone")).toEqual(["Organisation"]);
    expect(withContact("contactEmail")).toEqual(["Organisation"]);
    expect(reachable("PublicOrganisation").has("Organisation")).toBe(false);
  });
});
