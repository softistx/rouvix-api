import { describe, expect, test } from "bun:test";
import {
  type GraphQLNamedType,
  type GraphQLObjectType,
  getNamedType,
  isObjectType,
} from "graphql";
import { schema } from "@/http/schema";

// The leak spec of the receipt check and the poster (spec §5.14, §8): what a
// visitor reads names no account, phone, ID number, holder, token or original
// photo.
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

const BANNED =
  /^(authorId|accountId|phone|phoneNumber|e164|idFields|idNumber|idNumberHash|number|holderName|firstName|lastName|tokenHash|originalKey|sealed|vault)$/;

describe("what the public receipt check answers", () => {
  test("only valid, the day and the item type", () => {
    expect(fieldsOf("ReceiptCheck")).toEqual(["issuedOn", "itemType", "valid"]);
  });

  test("nothing reachable names an account, a phone, a number or a token", () => {
    expect(leaks(["ReceiptCheck"], BANNED)).toEqual([]);
  });
});

describe("what the poster returns", () => {
  test("the public view, a text, one photo key and the share links", () => {
    expect(fieldsOf("PosterData")).toEqual([
      "facebookUrl",
      "listing",
      "photoBlurred",
      "photoKey",
      "text",
      "url",
      "whatsappUrl",
    ]);
  });

  test("nothing reachable names an account, a phone, a number or an original photo", () => {
    expect(leaks(["PosterData"], BANNED)).toEqual([]);
  });
});

describe("what the receipt returns to its author", () => {
  test("never the token's hash nor the sealed ID fields", () => {
    expect(leaks(["LossReceipt"], BANNED)).toEqual([]);
    expect(fieldsOf("ReceiptFacts")).not.toContain("number");
  });
});
