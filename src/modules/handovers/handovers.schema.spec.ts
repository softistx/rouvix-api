import { describe, expect, test } from "bun:test";
import {
  type GraphQLNamedType,
  type GraphQLObjectType,
  getNamedType,
  isObjectType,
} from "graphql";
import { schema } from "@/http/schema";

// The leak spec of the handover (spec §5.11, §8): the code is shown once in
// the acceptance, never on the handover, and nothing names the two accounts.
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

const leaks = (roots: string[], banned: RegExp) =>
  roots.flatMap((root) =>
    [...reachable(root).values()].flatMap((type) =>
      Object.keys(type.getFields())
        .filter((name) => banned.test(name))
        .map((name) => `${type.name}.${name}`),
    ),
  );

describe("what a handover returns", () => {
  test("the handover shows a place, a time and its state", () => {
    expect(fieldsOf("Handover")).toEqual([
      "agreedAt",
      "at",
      "codeExpiresAt",
      "confirmedAt",
      "id",
      "placeCity",
      "placeLocation",
      "placeName",
      "proposedBy",
      "reviews",
      "safePlaceId",
      "status",
    ]);
  });

  test("only the acceptance carries the code, once", () => {
    expect(fieldsOf("HandoverAcceptance")).toEqual(["code", "handover"]);
    expect(leaks(["Handover", "Review"], /^(code|codeHash)$/)).toEqual([]);
  });

  test("accepting a counter answers the handover, never a code", () => {
    const mutations = (
      schema.getType("Mutation") as GraphQLObjectType
    ).getFields();
    for (const name of ["acceptCounterHandover", "counterHandover"]) {
      expect(String(mutations[name]?.type)).toBe("Handover!");
    }
  });

  // `safePlaceId` is not banned: it names a public police place, and the client
  // sends it back when it accepts.
  test("nothing reachable names an account, a hash or a phone", () => {
    const banned =
      /^(finderId|claimantId|accountId|fromId|toId|authorId|codeHash|phone|phoneNumber|e164|claimId)$/;
    expect(leaks(["Handover", "HandoverAcceptance", "Review"], banned)).toEqual(
      [],
    );
  });
});
