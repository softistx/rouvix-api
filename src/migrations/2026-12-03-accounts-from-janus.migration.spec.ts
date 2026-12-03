import { beforeEach, describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { freshMigrationDb, type RawDoc } from "~/migrations";
import {
  accountsFromJanus,
  id,
} from "./2026-12-03-accounts-from-janus.migration";

const list = [accountsFromJanus];
let db: Db;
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
  db = await freshMigrationDb(["translations", "accounts", "users"]);
  await db.collection<RawDoc>("users").insertMany([
    user("u1", {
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
    user("u2", { email: "bob@rouvix.test" }, false),
  ] as never);
});

const row = (key: string) =>
  db.collection<RawDoc>("accounts").findOne({ _id: key });

describe(id, () => {
  test("up copies each janus user's profile under the same id, users untouched", async () => {
    await migrate(db, list);
    expect(await row("u1")).toMatchObject({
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
    expect(await row("u2")).toMatchObject({
      locale: "fr",
      trustScore: 50,
      suspendedAt: null,
      disabledAt: at,
    });
    expect(await db.collection("users").countDocuments()).toBe(2);
    expect(await db.collection("accounts").countDocuments()).toBe(2);
  });

  test("a row edited since is not touched by a second run", async () => {
    await migrate(db, list);
    await db
      .collection("accounts")
      .updateOne({ _id: "u1" as never }, { $set: { trustScore: 10 } });
    await db.collection("_migrations").deleteMany({});
    await migrate(db, list);
    expect(await row("u1")).toMatchObject({ trustScore: 10 });
    expect(await db.collection("accounts").countDocuments()).toBe(2);
  });

  test("down deletes the copies only", async () => {
    await migrate(db, list);
    await db
      .collection<RawDoc>("accounts")
      .insertOne({ _id: "made-by-a-token", email: "x@rouvix.test" });
    await rollback(db, list, {});
    expect(await row("u1")).toBeNull();
    expect(await db.collection("accounts").countDocuments()).toBe(1);
    expect(await db.collection("users").countDocuments()).toBe(2);
  });
});
