import { describe, expect, test } from "bun:test";
import {
  type GraphQLNamedType,
  type GraphQLObjectType,
  getNamedType,
  isObjectType,
} from "graphql";
import { schema } from "@/http/schema";

// The leak spec of moderation (spec §5.13, §8): the reporter's identity never
// reaches the reported person, and the audit log is read by moderators and the
// platform admin alone. A report and an audit line are returned by the
// moderators' own operations, and by no public or member-facing type.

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

describe("what moderation keeps from the reported person", () => {
  test("the reporter and the reported ids exist on a report only", () => {
    expect(typesWith("reporterId")).toEqual(["Report"]);
    expect(typesWith("reportedId")).toEqual(["Report"]);
  });

  test("a report is returned by the moderators' operations alone", () => {
    expect(fieldsReturning("Report").sort()).toEqual([
      "Mutation.dismissReport",
      "Mutation.removeReportedListing",
      "Query.report",
      "ReportEdge.node",
    ]);
    expect(fieldsReturning("ReportConnection")).toEqual(["Query.reports"]);
  });

  test("filing a report answers a bare boolean, never the report", () => {
    const report = (schema.getMutationType() as GraphQLObjectType).getFields()[
      "report"
    ];
    expect(String(report?.type)).toBe("Boolean!");
  });

  test("no public or member type reaches a report or an audit line", () => {
    const roots = [
      "PublicOrganisation",
      "PublicListing",
      "Viewer",
      "Member",
      "Organisation",
    ];
    for (const root of roots) {
      if (schema.getType(root) === undefined) continue;
      const types = reachable(root);
      for (const name of ["Report", "AuditEntry", "VerificationRequest"]) {
        expect(types.has(name)).toBe(false);
      }
    }
  });
});

describe("who reads the audit log", () => {
  test("a line is returned by the audit log query alone", () => {
    expect(fieldsReturning("AuditEntry")).toEqual(["AuditEntryEdge.node"]);
    expect(fieldsReturning("AuditEntryConnection")).toEqual(["Query.auditLog"]);
  });

  test("it has no mutation: nothing writes or erases a line through the API", () => {
    const names = Object.keys(
      (schema.getMutationType() as GraphQLObjectType).getFields(),
    );
    expect(names.filter((name) => /audit/i.test(name))).toEqual([]);
  });
});
