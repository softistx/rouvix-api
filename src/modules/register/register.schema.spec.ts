import { describe, expect, test } from "bun:test";
import {
  type GraphQLNamedType,
  type GraphQLObjectType,
  getNamedType,
  isObjectType,
} from "graphql";
import { schema } from "@/http/schema";

// The leak spec of the register (spec §5.12, §8): an entry, who brought the
// item (`receivedFrom`), its history (`events[].by`) and its stored photo keys
// belong to the organisation's agents. They are reached through the register's
// own operations, and through no public type.

const objectTypes = Object.values(schema.getTypeMap()).filter(
  (type): type is GraphQLObjectType =>
    isObjectType(type) && !type.name.startsWith("__"),
);

const fieldsReturning = (name: string) =>
  objectTypes.flatMap((type) =>
    Object.values(type.getFields())
      .filter((field) => getNamedType(field.type).name === name)
      .map((field) => `${type.name}.${field.name}`),
  );

const typesWith = (field: string) =>
  objectTypes.filter((type) => field in type.getFields()).map((t) => t.name);

const reachable = (root: string) => {
  const seen = new Set<string>();
  const walk = (type: GraphQLNamedType) => {
    if (!isObjectType(type) || seen.has(type.name)) return;
    seen.add(type.name);
    for (const field of Object.values(type.getFields()))
      walk(getNamedType(field.type));
  };
  walk(schema.getType(root) as GraphQLNamedType);
  return seen;
};

describe("what the register keeps from the public", () => {
  test("the sensitive fields exist on the register's own types only", () => {
    expect(typesWith("receivedFrom")).toEqual(["RegisterEntry"]);
    expect(typesWith("documentKeys").sort()).toEqual([
      "RegisterEntry",
      "VerificationRequest",
    ]);
    expect(typesWith("by")).toEqual(["RegisterEvent"]);
    // `PublicListing.photoKeys` is the masked public photos of a listing, and
    // `ReportedListing.photoKeys` the same ones, for the moderators.
    expect(typesWith("photoKeys").sort()).toEqual([
      "PublicListing",
      "RegisterEntry",
      "ReportedListing",
    ]);
  });

  test("an entry is returned by the register's operations alone", () => {
    expect(fieldsReturning("RegisterEntry").sort()).toEqual([
      "Mutation.destroyRegisterEntry",
      "Mutation.handOverRegisterEntry",
      "Mutation.publishRegisterEntry",
      "Mutation.receiveRegisterItem",
      "Mutation.transferRegisterEntry",
      "Mutation.updateRegisterEntry",
      "Query.registerEntry",
      "RegisterEntryEdge.node",
    ]);
    expect(fieldsReturning("RegisterEntryConnection")).toEqual([
      "Query.registerEntries",
    ]);
    expect(fieldsReturning("RegisterEvent")).toEqual(["RegisterEntry.events"]);
  });

  test("no public type reaches an entry or an event", () => {
    for (const root of ["PublicOrganisation", "PublicListing"]) {
      const types = reachable(root);
      for (const name of [
        "RegisterEntry",
        "RegisterEvent",
        "RegisterStorage",
      ]) {
        expect(types.has(name)).toBe(false);
      }
    }
  });
});

describe("the pending handover of an entry", () => {
  test("is reached through an entry alone and carries no code", () => {
    expect(fieldsReturning("RegisterHandover")).toEqual([
      "RegisterEntry.handover",
    ]);
    const type = schema.getType("RegisterHandover") as GraphQLObjectType;
    expect(Object.keys(type.getFields()).sort()).toEqual([
      "at",
      "claimantName",
      "claimantPictureVersion",
      "codeExpiresAt",
      "conversationId",
      "id",
      "placeCity",
      "placeName",
      "status",
    ]);
  });
});
