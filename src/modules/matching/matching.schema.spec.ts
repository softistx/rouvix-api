import { describe, expect, test } from "bun:test";
import {
  type GraphQLNamedType,
  type GraphQLObjectType,
  getNamedType,
  isObjectType,
} from "graphql";
import { schema } from "@/http/schema";

// The leak spec of matching (spec §6, §8; AGENTS.md "Masked by default"): what a
// side reaches from a match is fixed here, so a field added to a match, or a
// type it comes to reach, fails until it is reviewed. A match holds a score and
// the other listing's PUBLIC view, and nothing of its author.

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

describe("what a side reaches from a match", () => {
  test("a match has exactly these fields: no author, no account, no hash, no point of its own", () => {
    expect(fieldsOf("Match")).toEqual([
      "createdAt",
      "id",
      "listing",
      "listingId",
      "reasons",
      "score",
      "status",
    ]);
  });

  test("it reaches the masked listing and nothing else", () => {
    expect([...reachable("Match").keys()].sort()).toEqual([
      "GeoPoint",
      "ListingAttributes",
      "Match",
      "PublicListing",
      "PublicPlace",
    ]);
  });

  test("the reasons are a closed list that names no data", () => {
    const reasons = schema.getType("MatchReason");
    const names = (reasons as never as { getValues(): { name: string }[] })
      .getValues()
      .map((value) => value.name);
    expect(names).toEqual([
      "ID_NUMBER",
      "CATEGORY",
      "PLACE",
      "DATE",
      "TEXT",
      "ATTRIBUTES",
    ]);
  });

  test("the settings hold the threshold and four weights only", () => {
    expect(fieldsOf("MatchingSettings")).toEqual([
      "attributesWeight",
      "dateWeight",
      "distanceWeight",
      "textWeight",
      "threshold",
    ]);
  });

  test("only the three match operations and the admin's settings are added to the roots", () => {
    const names = (root: string) =>
      Object.keys((schema.getType(root) as GraphQLObjectType).getFields());
    expect(
      names("Query")
        .filter((n) => /match/i.test(n))
        .sort(),
    ).toEqual(["matchesFor", "matchingSettings"]);
    expect(
      names("Mutation")
        .filter((n) => /match/i.test(n))
        .sort(),
    ).toEqual(["dismissMatch", "markMatchSeen", "updateMatchingSettings"]);
  });
});
