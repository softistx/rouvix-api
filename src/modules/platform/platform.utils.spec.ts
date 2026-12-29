import { describe, expect, test } from "bun:test";
import {
  actorOf,
  type LogEntry,
  type Operator,
} from "@softistx/alxia-operators";
import {
  apiRoleOf,
  byActor,
  logEntryView,
  operatorView,
  roleOfApi,
} from "./platform.utils";

const operator = {
  id: "o1",
  issuer: "https://issuer.test",
  subject: "sub-1",
  email: "one@rouvix.test",
  role: "admin",
  createdAt: new Date("2026-12-28T00:00:00Z"),
} as Operator;

const entry: LogEntry = {
  id: "l1",
  actor: actorOf(operator),
  action: "tenant.suspend",
  target: { type: "organisation", id: "x" },
  tenantId: "x",
  role: "admin",
  at: new Date("2026-12-28T00:00:00Z"),
};

const unknown = { name: null, pictureUrl: null };
const one = { name: "One", pictureUrl: "https://issuer.test/one.png" };

describe("the platform's views", () => {
  test("roles are said in capitals and read back", () => {
    expect(apiRoleOf("owner")).toBe("OWNER");
    expect(roleOfApi("VIEWER")).toBe("viewer");
  });

  test("an operator says whether it is the viewer", () => {
    expect(operatorView(operator, unknown, "sub-1").isSelf).toBe(true);
    expect(operatorView(operator, one, "sub-2")).toMatchObject({
      isSelf: false,
      name: "One",
      role: "ADMIN",
    });
    expect(operatorView(operator, one, "sub-2").pictureVersion).toMatch(
      /^\d+$/,
    );
    expect(operatorView(operator, unknown, "sub-2").pictureVersion).toBeNull();
  });

  test("a line names the operator and the organisation it knows", () => {
    const view = operatorView(operator, unknown, "sub-1");
    const known = byActor([operator], [view]);
    const organisations = new Map([["x", { id: "x", slug: "s", name: "N" }]]);
    expect(logEntryView(entry, known, organisations)).toMatchObject({
      operator: view,
      organisation: { slug: "s" },
      organisationId: "x",
      role: "ADMIN",
    });
  });

  test("a line about an operator names them while they are one", () => {
    const view = operatorView(operator, unknown, "sub-1");
    const known = byActor([operator], [view]);
    const about: LogEntry = {
      ...entry,
      target: { type: "operator", id: actorOf(operator) },
      tenantId: null,
    };
    expect(logEntryView(about, known, new Map()).target).toEqual({
      ...about.target,
      operator: view,
    });
    // Revoked since: the line keeps its identifier only.
    expect(logEntryView(about, new Map(), new Map()).target).toEqual({
      ...about.target,
      operator: null,
    });
    expect(logEntryView(entry, known, new Map()).target.operator).toBeNull();
  });

  test("a line of a former operator and no organisation names neither", () => {
    const bare = { ...entry, tenantId: null, role: null };
    expect(logEntryView(bare, new Map(), new Map())).toMatchObject({
      operator: null,
      organisation: null,
      organisationId: null,
      role: null,
    });
  });
});
