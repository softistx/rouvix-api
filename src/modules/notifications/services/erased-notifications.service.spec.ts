import { beforeEach, describe, expect, test } from "bun:test";
import { createMemoryMailer } from "@softistx/mail";
import type { DeliverJob } from "@softistx/notify";
import { createFakePushSender } from "@softistx/notify/testing";
import { mongo } from "@/config/db";
import { serverNotify } from "@/config/notify";
import { clearDatabase } from "~/db";
import { fakeSubscription } from "~/push";
import { recipientOf } from "../notifications.utils";
import { ErasedNotifications } from "./erased-notifications.service";

beforeEach(clearDatabase);

const issuer = "https://clavix.test";
const erased = new ErasedNotifications(mongo.db, issuer);

function kit() {
  const jobs: DeliverJob[] = [];
  const push = createFakePushSender({
    keys: { kid: "spec-key", publicKey: "BPublicKeyForSpecs" },
  });
  const mailer = createMemoryMailer();
  const notify = serverNotify({
    mongo,
    accounts: {
      find: async () =>
        ({ email: "a@rouvix.test", emailVerified: true }) as never,
    },
    push,
    mailer,
    from: "no-reply@rouvix.test",
    uiUrl: "https://rouvix.test",
    issuer,
    background: { run: () => {} },
    dispatcher: { enqueue: async (job) => void jobs.push(job) },
  });
  return { notify, push, mailer, jobs };
}

// Everything an account can have: a notice, a choice, a browser and the rows of
// the retired collections.
async function seed(
  notify: ReturnType<typeof kit>["notify"],
  sub: string,
  iss = issuer,
  n = 1,
) {
  const who = recipientOf(iss, sub);
  await notify.preferences.update(who, { value: { CLAIM: { mail: true } } });
  const device = await notify.subscribePush(who, fakeSubscription(n));
  const notice = await notify.notify(who, { type: "CLAIM" });
  return { device, notice };
}

const retired = async (sub: string) => {
  await mongo.db.collection("notifications").insertOne({ accountId: sub });
  await mongo.db
    .collection<{ _id: string }>("accountSettings")
    .insertOne({ _id: sub });
  await mongo.db.collection("pushSubscriptions").insertOne({ accountId: sub });
};

const rowsOf = async (sub: string, iss = issuer) =>
  Promise.all([
    mongo.db.notifyNotices.count({ iss, sub }),
    mongo.db.notifyPreferences.count({ iss, sub }),
    mongo.db.notifyPushSubscriptions.count({ iss, sub }),
  ]);

const retiredOf = async (sub: string) =>
  Promise.all([
    mongo.db.collection("notifications").countDocuments({ accountId: sub }),
    mongo.db
      .collection<{ _id: string }>("accountSettings")
      .countDocuments({ _id: sub }),
    mongo.db.collection("pushSubscriptions").countDocuments({ accountId: sub }),
  ]);

describe("ErasedNotifications", () => {
  test("deletes the account's rows, the retired copies included, and no other's", async () => {
    const { notify } = kit();
    await seed(notify, "gone", issuer, 1);
    await seed(notify, "kept", issuer, 2);
    await seed(notify, "gone", "https://other.test", 3);
    await retired("gone");
    await retired("kept");

    await erased.erase("gone");
    await erased.erase("gone");

    expect(await rowsOf("gone")).toEqual([0, 0, 0]);
    expect(await retiredOf("gone")).toEqual([0, 0, 0]);
    expect(await rowsOf("kept")).toEqual([1, 1, 1]);
    expect(await rowsOf("gone", "https://other.test")).toEqual([1, 1, 1]);
    expect(await retiredOf("kept")).toEqual([1, 1, 1]);
  });

  test("a delivery queued before is skipped and writes nothing back", async () => {
    const { notify, push, mailer, jobs } = kit();
    const { device, notice } = await seed(notify, "gone");
    await erased.erase("gone");

    const [job] = jobs;
    if (!job || !notice) throw new Error("no delivery was queued");
    expect(await notify.deliver(job)).toMatchObject({ push: [], mail: null });
    expect(await notify.planDelivery(notice.id)).toBeNull();
    expect((await notify.deliverPush(notice.id, device.id)).status).toBe(
      "skipped",
    );
    expect((await notify.deliverMail(notice.id)).status).toBe("skipped");
    expect(push.sent).toEqual([]);
    expect(mailer.sent).toEqual([]);
    expect(await rowsOf("gone")).toEqual([0, 0, 0]);
  });
});
