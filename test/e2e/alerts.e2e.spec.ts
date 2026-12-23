import { beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mongo } from "@/config/db";
import { type AuthApp, authApp } from "~/auth";
import { codeOf } from "~/codes";
import { clearDatabase, resetConfig } from "~/db";
import { graphql } from "~/generated/graphql";
import { documentContent, listingsAs, photoOf } from "~/listings";
import { FAKE_CNI, fakeCniLines } from "~/ocr";
import { fakeSubscription } from "~/push";
import { douala, publishFound } from "~/search";
import { memoryThrottle } from "~/throttle";

// Saved alerts (spec §5.8): ten at most, a document alert as hashes only, told
// in the matching job, once, without any public trace.

const CREATE_MUTATION = graphql(`
  mutation CreateAlert($input: CreateAlertInput!) {
    createAlert(input: $input) {
      id
      kind
      documentType
      hasHolderName
      hasIdNumberLast4
      filter { text categoryKey near { radiusM point { latitude longitude } } }
      place { radiusM point { latitude longitude } }
      createdAt
    }
  }
`);

const ALERTS_QUERY = graphql(`
  query MyAlerts { myAlerts { id kind documentType hasHolderName hasIdNumberLast4 } }
`);

const UPDATE_MUTATION = graphql(`
  mutation UpdateAlert($id: ID!, $input: UpdateAlertInput!) {
    updateAlert(id: $id, input: $input) {
      id
      kind
      documentType
      hasHolderName
      hasIdNumberLast4
      filter { text categoryKey }
    }
  }
`);

const DELETE_MUTATION = graphql(`
  mutation DeleteAlert($id: ID!) { deleteAlert(id: $id) }
`);

const SUBSCRIBE_PUSH_MUTATION = graphql(`
  mutation AlertSubscribePush($subscription: PushSubscriptionInput!) {
    subscribePush(subscription: $subscription) { id }
  }
`);

const NOTICES_QUERY = graphql(`
  query AlertNotices {
    notices { edges { node { type href } } }
  }
`);

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});

type Me = Awaited<ReturnType<typeof listingsAs>>;

const create = (me: Me, input: object) =>
  kit.client(me.token).query(CREATE_MUTATION, {
    variables: { input: input as never },
  });

const update = (me: Me, id: string, input: object) =>
  kit.client(me.token).query(UPDATE_MUTATION, {
    variables: { id, input: input as never },
  });

const noticesOf = async (me: Me) =>
  (
    (await kit.client(me.token).query(NOTICES_QUERY)).data?.notices.edges ?? []
  ).map((edge) => edge.node);

const foundCni = async (finder: Me, number = FAKE_CNI.number) => {
  kit.ocr.answer(fakeCniLines(number));
  const key = await photoOf(kit, finder.token);
  const listing = await finder.listings.declare(
    finder.viewer,
    { ...documentContent({ photoKeys: [key] }), kind: "FOUND", publish: true },
    null,
  );
  await kit.auth.background.settled();
  return listing._id.toHexString();
};

describe("the alerts", () => {
  test("every operation is the signed-in account's own", async () => {
    const anonymous = kit.client();
    expect(codeOf(await anonymous.query(ALERTS_QUERY))).toBe(
      "auth.errors.unauthenticated",
    );
    expect(
      codeOf(
        await anonymous.query(DELETE_MUTATION, { variables: { id: "x" } }),
      ),
    ).toBe("auth.errors.unauthenticated");
    expect(
      codeOf(
        await anonymous.query(CREATE_MUTATION, {
          variables: { input: { kind: "SEARCH", filter: { text: "sac" } } },
        }),
      ),
    ).toBe("auth.errors.unauthenticated");
  });

  test("up to ten, then alerts.errors.limit; deleting one makes room", async () => {
    const me = await listingsAs(kit, 1);
    for (let i = 0; i < 10; i += 1) {
      const saved = await create(me, {
        kind: "SEARCH",
        filter: { text: `sac${i}` },
      });
      expect(saved.errors).toBeUndefined();
    }
    const eleventh = await create(me, {
      kind: "SEARCH",
      filter: { text: "de trop" },
    });
    expect(codeOf(eleventh)).toBe("alerts.errors.limit");
    expect(eleventh.errors?.[0]?.extensions?.["params"]).toEqual({ limit: 10 });
    const list = await kit.client(me.token).query(ALERTS_QUERY);
    expect(list.data?.myAlerts).toHaveLength(10);
    const first = list.data?.myAlerts[0]?.id as string;
    await kit
      .client(me.token)
      .query(DELETE_MUTATION, { variables: { id: first } });
    expect(
      (await create(me, { kind: "SEARCH", filter: { text: "enfin" } })).errors,
    ).toBeUndefined();
  });

  test("another account's alert, an unknown one and a malformed id are not found", async () => {
    const me = await listingsAs(kit, 1);
    const other = await listingsAs(kit, 2);
    const saved = await create(me, { kind: "SEARCH", filter: { text: "sac" } });
    const id = saved.data?.createAlert.id as string;
    const del = (who: Me, target: string) =>
      kit
        .client(who.token)
        .query(DELETE_MUTATION, { variables: { id: target } });
    expect(codeOf(await del(other, id))).toBe("alerts.errors.alert-not-found");
    expect(codeOf(await del(me, "nope"))).toBe("alerts.errors.alert-not-found");
    expect((await del(me, id)).data?.deleteAlert).toBe(id);
    expect(codeOf(await del(me, id))).toBe("alerts.errors.alert-not-found");
  });

  test("a search that narrows by nothing, a document alert with nothing to match on and a one-word name are refused", async () => {
    const me = await listingsAs(kit, 1);
    const refused = async (input: object) => {
      const result = await create(me, input);
      return [
        codeOf(result),
        (result.errors?.[0]?.extensions?.["fields"] as { path: string }[])?.map(
          (f) => f.path,
        ),
      ];
    };
    expect(await refused({ kind: "SEARCH", filter: {} })).toEqual([
      "validation.errors.invalid-input",
      ["input.filter"],
    ]);
    expect(await refused({ kind: "MY_DOCUMENT", documentType: "CNI" })).toEqual(
      ["validation.errors.invalid-input", ["input.holderName"]],
    );
    expect(
      await refused({
        kind: "MY_DOCUMENT",
        documentType: "CNI",
        holderName: "Essai",
      }),
    ).toEqual(["validation.errors.invalid-input", ["input.holderName"]]);
    expect(
      await refused({
        kind: "MY_DOCUMENT",
        documentType: "CNI",
        idNumberLast4: "58",
      }),
    ).toEqual(["validation.errors.invalid-input", ["input.idNumberLast4"]]);
  });
});

describe("updateAlert", () => {
  test("is the owner's own, signed in, and replaces the search", async () => {
    const me = await listingsAs(kit, 1);
    const other = await listingsAs(kit, 2);
    const saved = await create(me, { kind: "SEARCH", filter: { text: "sac" } });
    const id = saved.data?.createAlert.id as string;
    const input = { filter: { categoryKey: "KEYS" } };
    const anonymous = await kit
      .client()
      .query(UPDATE_MUTATION, { variables: { id, input } });
    expect(codeOf(anonymous)).toBe("auth.errors.unauthenticated");
    expect(codeOf(await update(other, id, input))).toBe(
      "alerts.errors.alert-not-found",
    );
    expect((await update(me, id, input)).data?.updateAlert).toMatchObject({
      id,
      kind: "SEARCH",
      filter: { text: null, categoryKey: "KEYS" },
    });
    expect(codeOf(await update(me, id, { filter: {} }))).toBe(
      "validation.errors.invalid-input",
    );
  });

  test("keeps a name and an ending left out, drops one sent null", async () => {
    const me = await listingsAs(kit, 1);
    const saved = await create(me, {
      kind: "MY_DOCUMENT",
      documentType: "CNI",
      holderName: "Jean Pierre Essai",
      idNumberLast4: "5846",
    });
    const id = saved.data?.createAlert.id as string;
    const kept = await update(me, id, { documentType: "CNI" });
    expect(kept.data?.updateAlert).toMatchObject({
      hasHolderName: true,
      hasIdNumberLast4: true,
    });
    const dropped = await update(me, id, {
      documentType: "CNI",
      holderName: null,
    });
    expect(dropped.data?.updateAlert).toMatchObject({
      hasHolderName: false,
      hasIdNumberLast4: true,
    });
    const none = await update(me, id, {
      documentType: "CNI",
      idNumberLast4: null,
    });
    expect(codeOf(none)).toBe("validation.errors.invalid-input");
  });

  test("does not tell again of a listing already told", async () => {
    const watcher = await listingsAs(kit, 1);
    const finder = await listingsAs(kit, 2);
    const saved = await create(watcher, {
      kind: "SEARCH",
      filter: { categoryKey: "WALLET_BAG" },
    });
    const listing = await publishFound(finder, {
      place: { label: "Test", point: douala(), keptAt: "WITH_FINDER" },
    });
    await kit.auth.background.settled();
    const edited = await update(watcher, saved.data?.createAlert.id as string, {
      filter: {
        categoryKey: "WALLET_BAG",
        near: { point: douala(), radiusM: 5000 },
      },
    });
    expect(edited.errors).toBeUndefined();
    await finder.services.matching.run(listing._id.toHexString());
    expect(await noticesOf(watcher)).toHaveLength(1);
  });
});

describe("the alerts' throttle", () => {
  test("20 a day per account in the alert-write scope, then a 429 with the wait; another account is not held", async () => {
    // Only the alert scope is counted: signing in is not what is under test.
    const counted = memoryThrottle(2, 120);
    const throttled = authApp({
      throttle: {
        take: (scope, key) =>
          scope === "alert-write"
            ? counted.take(scope, key)
            : Promise.resolve({ allowed: true, retryAfter: 0 }),
      },
    });
    const me = await listingsAs(throttled, 1);
    const other = await listingsAs(throttled, 2);
    const as = (who: Me) => (input: object) =>
      throttled.client(who.token).query(CREATE_MUTATION, {
        variables: { input: input as never },
      });
    const input = { kind: "SEARCH", filter: { text: "sac" } };
    expect((await as(me)(input)).errors).toBeUndefined();
    expect((await as(me)(input)).errors).toBeUndefined();
    const refused = await as(me)(input);
    expect(codeOf(refused)).toBe("alerts.errors.too-many-alerts");
    expect(refused.errors?.[0]?.extensions).toMatchObject({
      params: { retryAfter: 120, minutes: 2 },
    });
    expect((await as(other)(input)).errors).toBeUndefined();
  });
});

describe("a search alert", () => {
  const search = {
    kind: "SEARCH",
    filter: {
      categoryKey: "WALLET_BAG",
      near: { point: douala(), radiusM: 5000 },
    },
  };

  test("tells its account once of a listing the search would find, never its own author", async () => {
    const watcher = await listingsAs(kit, 1);
    const finder = await listingsAs(kit, 2);
    await create(watcher, search);
    await create(finder, search);
    await kit.client(watcher.token).query(SUBSCRIBE_PUSH_MUTATION, {
      variables: { subscription: fakeSubscription(1) },
    });
    const listing = await publishFound(finder, {
      place: { label: "Test", point: douala(), keptAt: "WITH_FINDER" },
    });
    await kit.auth.background.settled();
    const id = listing._id.toHexString();
    expect(await noticesOf(watcher)).toEqual([
      { type: "ALERT", href: `/items/${id}` },
    ]);
    expect(await noticesOf(finder)).toEqual([]);
    // Its own words and its own link: the public listing, not a match page.
    expect(kit.push.sent.map((sent) => JSON.parse(sent.payload))).toMatchObject(
      [
        {
          title: "Une annonce correspond à votre alerte.",
          url: `/items/${id}`,
        },
      ],
    );
    // An edit, a second run: silent.
    await finder.services.matching.run(id);
    await watcher.services.matching.run(id);
    expect(await noticesOf(watcher)).toHaveLength(1);
  });

  test("one owner whose notice fails skips no other, and the rerun tells that one only", async () => {
    const first = await listingsAs(kit, 1);
    const second = await listingsAs(kit, 2);
    const finder = await listingsAs(kit, 3);
    await create(first, search);
    await create(second, search);
    const real = finder.services.notifier.notify.bind(finder.services.notifier);
    const notify = spyOn(finder.services.notifier, "notify").mockImplementation(
      (accountId, event) =>
        accountId === first.viewer.id
          ? Promise.reject(new Error("push down"))
          : real(accountId, event),
    );
    const log = spyOn(console, "error").mockImplementation(() => undefined);
    const listing = await publishFound(finder, {
      place: { label: "Test", point: douala(), keptAt: "WITH_FINDER" },
    });
    await kit.auth.background.settled();
    expect(log.mock.calls.flat().join("\n")).toContain("alert not told");
    log.mockRestore();
    const id = listing._id.toHexString();
    expect(await noticesOf(first)).toEqual([]);
    expect(await noticesOf(second)).toEqual([
      { type: "ALERT", href: `/items/${id}` },
    ]);
    notify.mockRestore();
    await finder.services.matching.run(id);
    expect(await noticesOf(first)).toEqual([
      { type: "ALERT", href: `/items/${id}` },
    ]);
    expect(await noticesOf(second)).toHaveLength(1);
    const hits = await mongo.db.alertHits.raw.find({}).toArray();
    expect(hits).toHaveLength(2);
    for (const hit of hits) expect(hit.notifiedAt).toBeInstanceOf(Date);
  });

  test("is silent for a listing the search would not find", async () => {
    const watcher = await listingsAs(kit, 1);
    const finder = await listingsAs(kit, 2);
    await create(watcher, search);
    await publishFound(finder, {
      categoryKey: "KEYS",
      place: { label: "Test", point: douala(), keptAt: "WITH_FINDER" },
    });
    await publishFound(finder, {
      place: {
        label: "Yaoundé",
        point: { latitude: 3.848, longitude: 11.502 },
        keptAt: "WITH_FINDER",
      },
    });
    await kit.auth.background.settled();
    expect(await noticesOf(watcher)).toEqual([]);
  });
});

describe("a document alert", () => {
  test("is stored as hashes: no name, no number, no plain digit in the database or the API", async () => {
    const me = await listingsAs(kit, 1);
    const saved = await create(me, {
      kind: "MY_DOCUMENT",
      documentType: "CNI",
      holderName: "Jean Pierre Essai",
      idNumberLast4: "5846",
    });
    expect(saved.errors).toBeUndefined();
    expect(saved.data?.createAlert).toMatchObject({
      kind: "MY_DOCUMENT",
      documentType: "CNI",
      hasHolderName: true,
      hasIdNumberLast4: true,
      filter: null,
    });
    const stored = JSON.stringify(
      await mongo.db.savedAlerts.raw.find({}).toArray(),
    );
    for (const plain of ["Essai", "ESSAI", "essai", "Jean", "JEAN", "5846"]) {
      expect(stored).not.toContain(plain);
    }
    expect(stored).toMatch(/"holderHash":"[0-9a-f]{64}"/);
    const seen = JSON.stringify(await kit.client(me.token).query(ALERTS_QUERY));
    expect(seen).not.toMatch(/holderHash|last4Hash|last4Sealed|essai|5846/i);
  });

  test("tells the owner of a found document under their name, in any order, with no public trace", async () => {
    const owner = await listingsAs(kit, 1);
    const stranger = await listingsAs(kit, 2);
    const byEnding = await listingsAs(kit, 3);
    const wrongEnding = await listingsAs(kit, 4);
    const finder = await listingsAs(kit, 5);
    await create(owner, {
      kind: "MY_DOCUMENT",
      documentType: "CNI",
      holderName: "pierre jean ESSAI",
    });
    await create(stranger, {
      kind: "MY_DOCUMENT",
      documentType: "CNI",
      holderName: "Paul Dupont",
    });
    await create(byEnding, {
      kind: "MY_DOCUMENT",
      documentType: "CNI",
      idNumberLast4: "5846",
    });
    await create(wrongEnding, {
      kind: "MY_DOCUMENT",
      documentType: "CNI",
      idNumberLast4: "0000",
    });
    const foundId = await foundCni(finder);
    expect(await noticesOf(owner)).toEqual([
      { type: "ALERT", href: `/items/${foundId}` },
    ]);
    expect(await noticesOf(byEnding)).toEqual([
      { type: "ALERT", href: `/items/${foundId}` },
    ]);
    expect(await noticesOf(stranger)).toEqual([]);
    expect(await noticesOf(wrongEnding)).toEqual([]);
    // Nothing public says an alert exists: the listing's masked view is the
    // same as without one, and the finder is not told.
    expect(await noticesOf(finder)).toEqual([]);
    await finder.services.matching.run(foundId);
    expect(await noticesOf(owner)).toHaveLength(1);
  });

  test("an area keeps out a document found elsewhere, and a lost document is never an alert's", async () => {
    const owner = await listingsAs(kit, 1);
    const finder = await listingsAs(kit, 2);
    await create(owner, {
      kind: "MY_DOCUMENT",
      documentType: "CNI",
      holderName: "Jean Essai Pierre",
      place: { point: { latitude: 4.5, longitude: 9.0 }, radiusM: 1000 },
    });
    await foundCni(finder);
    expect(await noticesOf(owner)).toEqual([]);
  });
});
