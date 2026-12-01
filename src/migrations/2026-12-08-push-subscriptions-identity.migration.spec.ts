import { beforeEach, describe, expect, test } from "bun:test";
import { migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { freshMigrationDb, type RawDoc } from "~/migrations";
import {
  id,
  pushSubscriptionsIdentity,
} from "./2026-12-08-push-subscriptions-identity.migration";

const list = [pushSubscriptionsIdentity];
const ME = "01933333-3333-7333-8333-333333333331";
let db: Db;

beforeEach(async () => {
  db = await freshMigrationDb();
  await db.collection<RawDoc>("pushSubscriptions").insertMany([
    { accountId: ME, endpoint: "https://push.example.com/a" },
    {
      accountId: ME,
      endpoint: "https://push.example.com/b",
      iss: "https://clavix.example.com",
      sub: "already",
    },
  ] as never);
});

const row = (endpoint: string) =>
  db.collection<RawDoc>("pushSubscriptions").findOne({ endpoint });

describe(id, () => {
  test("up keys an old row by (iss, sub) and keeps its accountId; a keyed row is not touched", async () => {
    await migrate(db, list);
    expect(await row("https://push.example.com/a")).toMatchObject({
      iss: "janus:rouvix",
      sub: ME,
      keyId: null,
      accountId: ME,
    });
    expect(await row("https://push.example.com/b")).toMatchObject({
      iss: "https://clavix.example.com",
      sub: "already",
    });
  });

  test("down takes the new fields off the rows it filled", async () => {
    await migrate(db, list);
    await rollback(db, list);
    const old = await row("https://push.example.com/a");
    expect(old).not.toHaveProperty("iss");
    expect(old).toMatchObject({ accountId: ME });
    expect(await row("https://push.example.com/b")).toMatchObject({
      sub: "already",
    });
  });
});
