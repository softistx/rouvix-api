import { beforeEach, describe, expect, test } from "bun:test";
import { toMongoJsonSchema } from "@softistx/mongo";
import { migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { accounts } from "@/modules/accounts/models";
import { freshMigrationDb, type RawDoc } from "~/migrations";
import {
  accountsFromJanus,
  id,
} from "./2026-12-03-accounts-from-janus.migration";

const list = [accountsFromJanus];
let db: Db;
const U1 = "01930000-0000-7000-8000-000000000001";
const U2 = "01930000-0000-7000-8000-000000000002";
const U3 = "01930000-0000-7000-8000-000000000003";
const at = new Date("2026-11-01T10:00:00Z");

const user = (key: string, fields: Record<string, unknown>, active = true) => ({
  _id: key,
  type: "user",
  active,
  fields,
  logins: [],
  password: null,
  emailVerifiedAt: null,
  version: 3,
  createdAt: at,
  updatedAt: at,
});

beforeEach(async () => {
  db = await freshMigrationDb(["translations", "users"]);
  // The collection as `db:sync` makes it: the strict validator of the model.
  await db.createCollection("accounts", {
    validator: { $jsonSchema: toMongoJsonSchema(accounts.schema) as never },
    validationLevel: "strict",
    validationAction: "error",
  });
  await db.collection<RawDoc>("users").insertMany([
    user(U1, {
      email: "Ada@Rouvix.test",
      phone: "+237600000001",
      contactPhone: "+237600000002",
      name: "Ada",
      locale: "en",
      countryCode: "CM",
      trustScore: 70,
      finderBadge: true,
      suspendedAt: "2026-11-02T00:00:00.000Z",
    }),
    user(U2, { email: "bob@rouvix.test" }, false),
    user(U3, {
      email: "cy@rouvix.test",
      name: `  ${"x".repeat(200)}  `,
      suspendedAt: "not a date",
    }),
  ] as never);
});

const row = (key: string) =>
  db.collection<RawDoc>("accounts").findOne({ _id: key });

describe(id, () => {
  test("up copies each janus user's profile under the same id, users untouched", async () => {
    await migrate(db, list);
    expect(await row(U1)).toMatchObject({
      email: "ada@rouvix.test",
      name: "Ada",
      locale: "en",
      countryCode: "CM",
      contactPhone: "+237600000002",
      provenPhone: "+237600000001",
      trustScore: 70,
      finderBadge: true,
      suspendedAt: new Date("2026-11-02T00:00:00.000Z"),
      disabledAt: null,
    });
    expect(await row(U2)).toMatchObject({
      locale: "fr",
      trustScore: 50,
      suspendedAt: null,
      disabledAt: at,
    });
    expect(await db.collection("users").countDocuments()).toBe(3);
    expect(await db.collection("accounts").countDocuments()).toBe(3);
  });

  test("the name is normalised and a bad suspension date is dropped", async () => {
    await migrate(db, list);
    const cy = await row(U3);
    expect(cy?.["name"]).toBe("x".repeat(120));
    expect(cy?.["suspendedAt"]).toBeNull();
  });

  test("a row edited since is not touched by a second run", async () => {
    await migrate(db, list);
    await db
      .collection("accounts")
      .updateOne({ _id: U1 as never }, { $set: { trustScore: 10 } });
    await db.collection("_migrations").deleteMany({});
    await migrate(db, list);
    expect(await row(U1)).toMatchObject({ trustScore: 10 });
    expect(await db.collection("accounts").countDocuments()).toBe(3);
  });

  test("down deletes the copies only", async () => {
    await migrate(db, list);
    await db.collection<RawDoc>("accounts").insertOne({
      _id: "01930000-0000-7000-8000-0000000000aa",
      email: "x@rouvix.test",
      name: null,
      locale: "fr",
      countryCode: null,
      contactPhone: null,
      provenPhone: null,
      trustScore: 50,
      finderBadge: false,
      suspendedAt: null,
      emailVerified: false,
      disabledAt: null,
      createdAt: at,
      updatedAt: at,
    });
    await rollback(db, list, {});
    expect(await row(U1)).toBeNull();
    expect(await db.collection("accounts").countDocuments()).toBe(1);
    expect(await db.collection("users").countDocuments()).toBe(3);
  });
});
