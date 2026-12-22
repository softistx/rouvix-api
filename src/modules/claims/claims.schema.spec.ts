import { describe, expect, test } from "bun:test";
import {
  type GraphQLNamedType,
  type GraphQLObjectType,
  getNamedType,
  isObjectType,
} from "graphql";
import { schema } from "@/http/schema";

// The leak spec of the claims (spec §5.9, §8): a claimant reads its own
// answers and where the claim stands, never the selfie, the digits or a hash;
// a finder reads the answers and whether the digits matched, never who the
// claimant is nor the digits.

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

describe("what a claim returns", () => {
  test("a claimant reads these fields", () => {
    expect(fieldsOf("Claim")).toEqual([
      "answers",
      "createdAt",
      "decidedAt",
      "id",
      "listing",
      "listingId",
      "status",
    ]);
  });

  test("a claimant reads of the listing what the public view shows", () => {
    expect(fieldsOf("ClaimedListing")).toEqual([
      "categoryKey",
      "documentType",
      "id",
      "kind",
      "status",
      "title",
    ]);
  });

  test("a finder reads these fields", () => {
    expect(fieldsOf("ClaimReview")).toEqual([
      "answers",
      "createdAt",
      "decidedAt",
      "digitsMatched",
      "id",
      "selfieKey",
      "status",
    ]);
  });

  test("neither reaches a listing, an account, a hash or the digits", () => {
    const banned =
      /^(claimantId|accountId|authorId|selfieViews|idNumberLast4|last4Hash|last4Sealed|idLast4Hash|idFields|listing)$/;
    for (const root of ["Claim", "ClaimReview", "ClaimRequirements"]) {
      const found = [...reachable(root).values()].flatMap((type) =>
        Object.keys(type.getFields())
          // The claimant's own `Claim.listing` is the masked `ClaimedListing`.
          .filter((name) => `${type.name}.${name}` !== "Claim.listing")
          .filter((name) => banned.test(name))
          .map((name) => `${type.name}.${name}`),
      );
      expect(found).toEqual([]);
    }
  });
});
