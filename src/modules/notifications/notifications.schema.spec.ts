import { describe, expect, test } from "bun:test";
import {
  type GraphQLNamedType,
  type GraphQLObjectType,
  getNamedType,
  isObjectType,
} from "graphql";
import { schema } from "@/http/schema";

// The leak spec of the notifications (spec §5.6 and §8): what a notice, the
// preferences and an account's address can show, read from the schema. No phone
// number, no ID data, no item detail in a notice; no push endpoint or key ever
// returned; the e-mail address is the holder's own.

const typeMap = schema.getTypeMap();
const objectTypes = Object.values(typeMap).filter(
  (type): type is GraphQLObjectType =>
    isObjectType(type) && !type.name.startsWith("__"),
);
const fieldsOf = (name: string) =>
  Object.keys((typeMap[name] as GraphQLObjectType).getFields()).sort();
const fieldsReturning = (target: GraphQLNamedType) =>
  objectTypes.flatMap((type) =>
    Object.values(type.getFields())
      .filter((field) => getNamedType(field.type) === target)
      .map((field) => `${type.name}.${field.name}`),
  );

describe("notifications in the schema", () => {
  test("a notice carries its words and its link, and no record of the item", () => {
    expect(fieldsOf("Notice")).toEqual([
      "body",
      "createdAt",
      "href",
      "id",
      "readAt",
      "title",
      "type",
    ]);
  });

  test("a notice is reachable through the account's own connection only", () => {
    expect(fieldsReturning(typeMap["Notice"] as GraphQLNamedType)).toEqual([
      "NoticeEdge.node",
    ]);
    expect(
      fieldsReturning(typeMap["NoticeConnection"] as GraphQLNamedType),
    ).toEqual(["Query.notices"]);
  });

  test("the preferences are the account's own, through two operations only", () => {
    expect(
      fieldsReturning(typeMap["NotificationPreferences"] as GraphQLNamedType),
    ).toEqual([
      "Query.notificationPreferences",
      "Mutation.updateNotificationPreferences",
    ]);
  });

  test("no type returns a push key: an endpoint comes back to its own browser only", () => {
    const names = objectTypes.flatMap((type) =>
      Object.keys(type.getFields())
        .filter((name) => /endpoint|p256dh|secret|^auth$/i.test(name))
        .map((name) => `${type.name}.${name}`),
    );
    expect(names).toEqual(["PushDevice.endpoint"]);
    expect(fieldsReturning(typeMap["PushDevice"] as GraphQLNamedType)).toEqual([
      "Mutation.subscribePush",
    ]);
  });

  test("the only fields called email are the holder's own, an organisation's contact and the operators'", () => {
    const emails = objectTypes.flatMap((type) =>
      Object.keys(type.getFields())
        .filter((name) => /mail/i.test(name))
        .map((name) => `${type.name}.${name}`),
    );
    // `Organisation.contactEmail` is the organisation's own address, read by
    // its members only (`PublicOrganisation` has none: its leak spec).
    // `Member.emailMasked` is masked, read by the organisation's members.
    // `Operator` and `OperatorInvitation` are read by the operators only
    // (`requireOperator`).
    expect(emails.sort()).toEqual([
      "Account.email",
      "Account.emailVerified",
      "Member.emailMasked",
      "Operator.email",
      "OperatorInvitation.email",
      "Organisation.contactEmail",
    ]);
  });
});
