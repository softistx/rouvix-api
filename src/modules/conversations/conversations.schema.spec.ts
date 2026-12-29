import { describe, expect, test } from "bun:test";
import {
  type GraphQLNamedType,
  type GraphQLObjectType,
  getNamedType,
  isObjectType,
} from "graphql";
import { schema } from "@/http/schema";

// The leak spec of the masked chat (spec §5.10, §8): a side reads display
// names, a badge and a photo, never the other side's account, phone or id, and a
// message never names its sender.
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

describe("what a conversation returns", () => {
  test("the other side is a display name, a badge and a photo version", () => {
    expect(fieldsOf("Participant")).toEqual([
      "displayName",
      "finderBadge",
      "pictureVersion",
    ]);
  });

  test("a message names no sender", () => {
    expect(fieldsOf("Message")).toEqual([
      "createdAt",
      "id",
      "mine",
      "photoKey",
      "scamWarning",
      "text",
    ]);
  });

  test("nothing reachable names an account, a phone or a blocker", () => {
    const banned =
      /^(finderId|claimantId|accountId|senderId|authorId|blockedBy|phone|phoneNumber|e164|claimId|reportedBy)$/;
    expect(leaks(["Conversation", "Message", "Participant"], banned)).toEqual(
      [],
    );
  });
});
