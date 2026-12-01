import { beforeEach, describe, expect, test } from "bun:test";
import { syncCollection } from "@softistx/mongo";
import { migrate, rollback } from "@softistx/mongo/migrations";
import type { Db } from "mongodb";
import { pushSubscriptions } from "@/modules/notifications/models";
import { freshMigrationDb, type RawDoc } from "~/migrations";
import {
  id,
  pushSubscriptionsIdentity,
} from "./2026-12-08-push-subscriptions-identity.migration";

const list = [pushSubscriptionsIdentity];
const ME = "01933333-3333-7333-8333-333333333331";
const OTHER = "01933333-3333-7333-8333-333333333332";
let db: Db;

beforeEach(async () => {
  db = await freshMigrationDb(["translations", "pushSubscriptions"]);
  // As a deploy does: db:sync (the new strict validator) runs before db:migrate.
  // The old rows are written past it, the way they were before the sync.
  await syncCollection(db, pushSubscriptions);
  await db.collection<RawDoc>("pushSubscriptions").insertMany(
    [
      { accountId: ME, endpoint: "https://push.example.com/a" },
      {
        accountId: ME,
        endpoint: "https://push.example.com/b",
        iss: "https://clavix.example.com",
        sub: "already",
      },
    ] as never,
    { bypassDocumentValidation: true },
  );
});

const row = (endpoint: string) =>
  db.collection<RawDoc>("pushSubscriptions").findOne({ endpoint });

describe(id, () => {
  test("up keys an old row by (iss, sub) and unsets its accountId, under the validator; a keyed row is not touched", async () => {
    await migrate(db, list);
    expect(await row("https://push.example.com/a")).toMatchObject({
      iss: "janus:rouvix",
      sub: ME,
      keyId: null,
    });
    expect(await row("https://push.example.com/a")).not.toHaveProperty(
      "accountId",
    );
    expect(await row("https://push.example.com/b")).toMatchObject({
      iss: "https://clavix.example.com",
      sub: "already",
    });
  });

  test("down hands every janus row back to its current owner", async () => {
    await migrate(db, list);
    await db.collection<RawDoc>("pushSubscriptions").insertMany(
      [
        // a browser that moved to another account: stale accountId, sub is the owner
        {
          accountId: ME,
          iss: "janus:rouvix",
          sub: OTHER,
          keyId: "k1",
          endpoint: "https://push.example.com/moved",
        },
        // a row made after `up`: no accountId at all
        {
          iss: "janus:rouvix",
          sub: OTHER,
          keyId: "k1",
          endpoint: "https://push.example.com/new",
        },
      ] as never,
      { bypassDocumentValidation: true },
    );
    await rollback(db, list);
    const old = await row("https://push.example.com/a");
    expect(old).not.toHaveProperty("iss");
    expect(old).toMatchObject({ accountId: ME });
    for (const endpoint of ["moved", "new"]) {
      const back = await row(`https://push.example.com/${endpoint}`);
      expect(back).toMatchObject({ accountId: OTHER });
      expect(back).not.toHaveProperty("sub");
      expect(back).not.toHaveProperty("keyId");
    }
    expect(await row("https://push.example.com/b")).toMatchObject({
      sub: "already",
    });
  });
});
