import { beforeEach, describe, expect, test } from "bun:test";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase, resetConfig } from "~/db";
import { listingsAs } from "~/listings";
import { fakeSubscription } from "~/push";

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});

describe("OwnNotifications", () => {
  test("an account reads and marks its own notices only", async () => {
    const me = await listingsAs(kit, 1);
    const other = await listingsAs(kit, 2);
    await other.services.notifier.notify(other.account.id, {
      kind: "MESSAGE",
    });
    const own = me.services.notifications;
    expect((await own.list(me.account.id, { first: 10 })).items).toEqual([]);
    expect(await own.markRead(me.account.id, "all")).toBe(0);
    expect(
      (await other.services.notifications.list(other.account.id, { first: 10 }))
        .unreadCount,
    ).toBe(1);
  });

  test("a refusal of the package is one of the app's codes", async () => {
    const me = await listingsAs(kit, 1);
    const own = me.services.notifications;
    await expect(
      own.updatePreferences(me.account.id, {
        value: { MATCH: { inApp: false } },
      }),
    ).rejects.toMatchObject({
      extensions: { code: "notifications.errors.channel-locked" },
    });
    await expect(
      own.subscribePush(me.account.id, {
        ...fakeSubscription(1),
        endpoint: "https://10.0.0.5/send",
      }),
    ).rejects.toMatchObject({
      extensions: { code: "notifications.errors.invalid-subscription" },
    });
  });
});
