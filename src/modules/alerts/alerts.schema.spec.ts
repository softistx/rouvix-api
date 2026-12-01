import { describe, expect, test } from "bun:test";
import {
  type GraphQLNamedType,
  type GraphQLObjectType,
  getNamedType,
  isObjectType,
} from "graphql";
import { schema } from "@/http/schema";

// The leak spec of the alerts (spec §5.8, §8): a document alert is stored as
// hashes, and no read of it returns a name, a number's end or a hash: only
// whether each was given.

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

describe("what an alert returns", () => {
  test("a saved alert has exactly these fields", () => {
    expect(
      Object.keys(
        (schema.getType("SavedAlert") as GraphQLObjectType).getFields(),
      ).sort(),
    ).toEqual([
      "createdAt",
      "documentType",
      "filter",
      "hasHolderName",
      "hasIdNumberLast4",
      "id",
      "kind",
      "place",
    ]);
  });

  test("it reaches the filter, a point and a distance, and no account", () => {
    expect([...reachable("SavedAlert").keys()].sort()).toEqual([
      "AlertFilter",
      "AlertNear",
      "GeoPoint",
      "SavedAlert",
    ]);
    const banned =
      /^(ownerId|accountId|holderHash|last4Hash|last4Sealed|holderName|idNumberLast4|countryCode)$/;
    const found = [...reachable("SavedAlert").values()].flatMap((type) =>
      Object.keys(type.getFields())
        .filter((name) => banned.test(name))
        .map((name) => `${type.name}.${name}`),
    );
    expect(found).toEqual([]);
  });
});
