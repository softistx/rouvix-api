import { beforeEach, describe, expect, test } from "bun:test";
import { mongo } from "@/config/db";
import { type AuthApp, authApp } from "~/auth";
import { clearDatabase, resetConfig } from "~/db";
import { accountOf, fakeE164 } from "~/fixtures";
import { documentContent, listingsAs, lostContent } from "~/listings";
import { fakeSubscription } from "~/push";

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});

async function recipient() {
  const me = await listingsAs(kit, 1, { uiUrl: "https://rouvix.test" });
  await kit.auth.accounts.update(me.account, { emailVerified: false });
  const own = me.services.notifications;
  const verify = async (email = "person@example.test") => {
    await kit.auth.accounts.update(me.account.id, { email });
    await kit.auth.accounts.update(me.account, { emailVerified: true });
  };
  const choose = (change: Parameters<typeof own.updatePreferences>[1]) =>
    own.updatePreferences(me.account.id, change);
  const subscribe = (n: number) =>
    own.subscribePush(me.account.id, fakeSubscription(n));
  const notify = async (
    event: Parameters<typeof me.services.notifier.notify>[1],
  ) => {
    const notice = await me.services.notifier.notify(me.account.id, event);
    await kit.auth.background.settled();
    return notice;
  };
  return { me, verify, choose, subscribe, notify };
}

const pushed = () => kit.push.sent.map((sent) => JSON.parse(sent.payload));
// What a person can see or open: the tag stays inside the browser.
const shown = () => pushed().map(({ tag: _, ...visible }) => visible);

const listingOf = (
  me: Awaited<ReturnType<typeof listingsAs>>,
  content = lostContent(),
  kind: "LOST" | "FOUND" = "LOST",
) =>
  me.listings
    .declare(me.viewer, { ...content, kind, publish: true }, null)
    .then((listing) => listing._id.toHexString());

describe("notify", () => {
  test("always records the notice, whatever the preferences", async () => {
    const { me, choose, notify } = await recipient();
    await choose({ value: { CLAIM: { push: false } } });
    const notice = await notify({ kind: "CLAIM" });
    expect(notice).toMatchObject({ sub: me.account.id, type: "CLAIM" });
    expect(await mongo.db.notifyNotices.count({})).toBe(1);
    expect(kit.push.sent).toEqual([]);
  });

  test("pushes to each browser with the generic words and no item detail", async () => {
    const { me, subscribe, notify } = await recipient();
    await subscribe(1);
    await subscribe(2);
    const listing = await listingOf(me);
    await notify({ kind: "MATCH", listingId: listing });
    expect(kit.push.sent.map((sent) => sent.target.endpoint).sort()).toEqual([
      fakeSubscription(1).endpoint,
      fakeSubscription(2).endpoint,
    ]);
    expect(pushed()[0]).toMatchObject({
      title: "Un objet pourrait correspondre à une de vos annonces.",
      url: "/me",
    });
    expect(pushed()[0]).not.toHaveProperty("body");
    expect(JSON.stringify(pushed())).not.toContain("Téléphone");
    // The tag alone names the listing: never shown, it lets a later notice of
    // the same kind replace this one on the device.
    expect(pushed()[0]).toHaveProperty("tag", `MATCH:${listing}`);
    expect(JSON.stringify(shown())).not.toContain(listing);
  });

  test("words the push in the account's language", async () => {
    const { me, subscribe, notify } = await recipient();
    await kit.auth.accounts.update(me.account.id, { locale: "en" });
    await subscribe(1);
    await notify({ kind: "MESSAGE" });
    expect(pushed()[0]).toMatchObject({
      title: "You have a new message.",
      url: "/messages",
    });
  });

  test("a type the account turned off sends no push and no mail", async () => {
    const { choose, subscribe, verify, notify } = await recipient();
    await verify();
    await subscribe(1);
    await choose({ value: { MESSAGE: { push: false, mail: false } } });
    await notify({ kind: "MESSAGE" });
    expect(kit.push.sent).toEqual([]);
    expect(kit.mailer.sent).toEqual([]);
  });

  test("with previews on, an object's title and its page", async () => {
    const { me, choose, subscribe, notify } = await recipient();
    await subscribe(1);
    await choose({ showPreviews: true });
    const listing = await listingOf(me);
    await notify({ kind: "MATCH", listingId: listing });
    expect(pushed()[0]).toMatchObject({
      body: expect.stringContaining("Téléphone noir perdu"),
      url: `/items/${listing}`,
    });
  });

  test("with previews on, an ID document's title is still never sent", async () => {
    const { me, choose, subscribe, verify, notify } = await recipient();
    await verify();
    await subscribe(1);
    await choose({ showPreviews: true, value: { CLAIM: { mail: true } } });
    const draft = await me.listings.declare(
      me.viewer,
      { ...documentContent({ title: "CNI de Aïcha Test" }), kind: "FOUND" },
      null,
    );
    await notify({ kind: "CLAIM", listingId: draft._id.toHexString() });
    expect(kit.push.sent).toHaveLength(1);
    expect(kit.mailer.sent).toHaveLength(1);
    const everything = JSON.stringify([shown(), kit.mailer.sent]);
    expect(everything).not.toContain("Aïcha");
    expect(everything).not.toContain("CNI");
    expect(everything).not.toContain(draft._id.toHexString());
    expect(pushed()[0]?.url).toBe("/me");
  });

  test("with previews on, a title carrying a number is never sent", async () => {
    const { me, choose, subscribe, notify } = await recipient();
    await subscribe(1);
    await choose({ showPreviews: true });
    const listing = await listingOf(
      me,
      lostContent({ title: "Téléphone, appeler le 6 00 00 00 99" }),
    );
    await notify({ kind: "MATCH", listingId: listing });
    expect(JSON.stringify(pushed())).not.toContain("00 00");
    expect(pushed()[0]).not.toHaveProperty("body");
  });

  test("forgets a browser the push service says is gone", async () => {
    const { subscribe, notify } = await recipient();
    for (const n of [1, 2]) await subscribe(n);
    kit.push.sender.send = async (target) => ({
      kind: target.endpoint === fakeSubscription(1).endpoint ? "gone" : "sent",
    });
    await notify({ kind: "MESSAGE" });
    const left = await mongo.db.notifyPushSubscriptions.raw.find({}).toArray();
    expect(left.map((row) => row["endpoint"])).toEqual([
      fakeSubscription(2).endpoint,
    ]);
  });

  test("a mail goes to a verified address only, in the background", async () => {
    const { choose, verify, notify } = await recipient();
    await choose({ value: { CLAIM: { mail: true } } });
    await notify({ kind: "CLAIM" });
    expect(kit.mailer.sent).toEqual([]);
    await kit.auth.accounts.update(
      (await accountOf(kit, fakeE164(1)))?.id ?? "",
      { email: "person@example.test" },
    );
    await notify({ kind: "CLAIM" });
    expect(kit.mailer.sent).toEqual([]);
    await verify();
    await notify({ kind: "CLAIM" });
    expect(kit.mailer.sent).toHaveLength(1);
    const mail = kit.mailer.sent[0];
    expect(mail?.to).toBe("person@example.test");
    expect(mail?.from).toBe("no-reply@rouvix.test");
    expect(mail?.text).toContain("https://rouvix.test/me");
  });

  test("no mail without the preference, though the address is verified", async () => {
    const { verify, notify } = await recipient();
    await verify();
    await notify({ kind: "CLAIM" });
    expect(kit.mailer.sent).toEqual([]);
  });

  test("a mailer that fails never fails the notice", async () => {
    const { choose, verify, notify } = await recipient();
    await verify();
    await choose({ value: { CLAIM: { mail: true } } });
    const log = console.error;
    console.error = () => {};
    kit.mailer.failNext();
    try {
      expect(await notify({ kind: "CLAIM" })).not.toBeNull();
    } finally {
      console.error = log;
    }
    expect(await mongo.db.notifyNotices.count({})).toBe(1);
  });

  test("a suspended account gets the notice and nothing else", async () => {
    const { me, subscribe, choose, verify, notify } = await recipient();
    await verify();
    await subscribe(1);
    await choose({ value: { MESSAGE: { mail: true } } });
    await kit.auth.accounts.update(me.account.id, {
      suspendedAt: new Date(kit.clock.now()),
    });
    expect(await notify({ kind: "MESSAGE" })).not.toBeNull();
    expect(kit.push.sent).toEqual([]);
    expect(kit.mailer.sent).toEqual([]);
  });

  test("an unknown account is told nothing, and nothing is recorded", async () => {
    const { me } = await recipient();
    expect(
      await me.services.notifier.notify(
        "01933333-3333-7333-8333-333333333333",
        { kind: "MESSAGE" },
      ),
    ).toBeNull();
    expect(await mongo.db.notifyNotices.count({})).toBe(0);
  });
});
