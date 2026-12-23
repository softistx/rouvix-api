import { beforeEach, describe, expect, test } from "bun:test";
import { type AuthApp, authApp } from "~/auth";
import { codeOf } from "~/codes";
import { clearDatabase, resetConfig } from "~/db";
import { fakeE164, signedIn } from "~/fixtures";
import { graphql } from "~/generated/graphql";
import { listingsAs } from "~/listings";
import { fakeSubscription } from "~/push";

const NOTICES_QUERY = graphql(`
  query CentreNotices($first: Int! = 20, $after: String, $unread: Boolean) {
    notices(first: $first, after: $after, unread: $unread) {
      unreadCount
      seenUpTo
      pageInfo { hasNextPage endCursor }
      edges { node { id type title body href createdAt readAt } }
    }
  }
`);

const MARK_READ_MUTATION = graphql(`
  mutation CentreMarkRead($ids: [ID!]) {
    markNoticesRead(ids: $ids)
  }
`);

const MARK_SEEN_MUTATION = graphql(`
  mutation CentreMarkSeen($upTo: DateTime!) {
    markNoticesSeen(upTo: $upTo)
  }
`);

const PREFERENCES_QUERY = graphql(`
  query CentrePreferences {
    notificationPreferences {
      preferences { type channel enabled }
      showPreviews
      push { available publicKey kid }
    }
  }
`);

const UPDATE_PREFERENCES_MUTATION = graphql(`
  mutation CentreUpdatePreferences(
    $preferences: [NotificationPreferenceInput!]
    $showPreviews: Boolean
  ) {
    updateNotificationPreferences(
      preferences: $preferences
      showPreviews: $showPreviews
    ) {
      preferences { type channel enabled }
      showPreviews
    }
  }
`);

const SUBSCRIBE_PUSH_MUTATION = graphql(`
  mutation CentreSubscribePush($subscription: PushSubscriptionInput!) {
    subscribePush(subscription: $subscription) { id endpoint }
  }
`);

const UNSUBSCRIBE_PUSH_MUTATION = graphql(`
  mutation CentreUnsubscribePush($endpoint: String!) {
    unsubscribePush(endpoint: $endpoint)
  }
`);

const LOCALE_MUTATION = graphql(`
  mutation CentreLocale {
    updateProfile(input: { locale: EN }) { locale }
  }
`);

let kit: AuthApp;
beforeEach(async () => {
  await clearDatabase();
  await resetConfig();
  kit = authApp();
});

const refusals = async (client: ReturnType<AuthApp["client"]>) => [
  codeOf(await client.query(NOTICES_QUERY)),
  codeOf(await client.query(MARK_READ_MUTATION)),
  codeOf(
    await client.query(MARK_SEEN_MUTATION, {
      variables: { upTo: new Date(kit.clock.now()).toISOString() },
    }),
  ),
  codeOf(await client.query(PREFERENCES_QUERY)),
  codeOf(await client.query(UPDATE_PREFERENCES_MUTATION)),
  codeOf(
    await client.query(SUBSCRIBE_PUSH_MUTATION, {
      variables: { subscription: fakeSubscription(1) },
    }),
  ),
  codeOf(
    await client.query(UNSUBSCRIBE_PUSH_MUTATION, {
      variables: { endpoint: "x" },
    }),
  ),
];

const enabled = (
  rows: readonly { type: string; channel: string; enabled: boolean }[],
  type: string,
) =>
  Object.fromEntries(
    rows.filter((r) => r.type === type).map((r) => [r.channel, r.enabled]),
  );

describe("guards", () => {
  test("every operation needs a signed-in account", async () => {
    expect(await refusals(kit.client())).toEqual(
      new Array(7).fill("auth.errors.unauthenticated"),
    );
  });

  test("a suspended account is refused", async () => {
    const { account, token } = await signedIn(kit);
    await kit.auth.accounts.update(account.id, {
      suspendedAt: new Date(kit.clock.now()),
    });
    expect(await refusals(kit.client(token))).toEqual(
      new Array(7).fill("accounts.errors.suspended"),
    );
  });
});

describe("preferences", () => {
  test("the defaults, then the choices saved", async () => {
    const { token } = await signedIn(kit);
    const client = kit.client(token);
    const first = (await client.query(PREFERENCES_QUERY)).data
      ?.notificationPreferences;
    expect(first?.showPreviews).toBe(false);
    expect(first?.push).toEqual({
      available: true,
      publicKey: "BPublicKeyForSpecs",
      kid: "spec-key",
    });
    expect(first?.preferences).toHaveLength(21);
    expect(enabled(first?.preferences ?? [], "MATCH")).toEqual({
      IN_APP: true,
      PUSH: true,
      MAIL: false,
    });
    const saved = await client.query(UPDATE_PREFERENCES_MUTATION, {
      variables: {
        preferences: [{ type: "MATCH", channel: "PUSH", enabled: false }],
        showPreviews: true,
      },
    });
    const view = saved.data?.updateNotificationPreferences;
    expect(view?.showPreviews).toBe(true);
    expect(enabled(view?.preferences ?? [], "MATCH")["PUSH"]).toBe(false);
  });

  test("the in-app channel is locked and an unknown type refused", async () => {
    const { token } = await signedIn(kit);
    const client = kit.client(token);
    const change = async (type: string, channel: "IN_APP" | "PUSH") =>
      codeOf(
        await client.query(UPDATE_PREFERENCES_MUTATION, {
          variables: { preferences: [{ type, channel, enabled: false }] },
        }),
      );
    expect(await change("MATCH", "IN_APP")).toBe(
      "notifications.errors.channel-locked",
    );
    expect(await change("NOPE", "PUSH")).toBe(
      "notifications.errors.unknown-type",
    );
  });

  test("the account's language is saved on its profile", async () => {
    const { token } = await signedIn(kit);
    const saved = await kit.client(token).query(LOCALE_MUTATION);
    expect(saved.data?.updateProfile.locale).toBe("EN");
  });
});

describe("the notices", () => {
  test("lists the account's own, seen and read without touching another's", async () => {
    const me = await listingsAs(kit, 1);
    const other = await listingsAs(kit, 2);
    await me.services.notifier.notify(me.account.id, { kind: "MATCH" });
    await me.services.notifier.notify(me.account.id, { kind: "CLAIM" });
    await other.services.notifier.notify(other.account.id, {
      kind: "MESSAGE",
    });
    const client = kit.client(me.token);
    const list = (await client.query(NOTICES_QUERY)).data?.notices;
    expect(list?.unreadCount).toBe(2);
    expect(list?.edges.map((e) => e.node.type).sort()).toEqual([
      "CLAIM",
      "MATCH",
    ]);
    const theirs = (await kit.client(other.token).query(NOTICES_QUERY)).data
      ?.notices.edges[0]?.node.id as string;
    const mine = list?.edges[0]?.node.id as string;
    const one = await client.query(MARK_READ_MUTATION, {
      variables: { ids: [mine, theirs] },
    });
    expect(one.data?.markNoticesRead).toBe(1);
    const rest = await client.query(MARK_READ_MUTATION);
    expect(rest.data?.markNoticesRead).toBe(1);
    expect((await client.query(NOTICES_QUERY)).data?.notices.unreadCount).toBe(
      0,
    );
    expect(
      (await kit.client(other.token).query(NOTICES_QUERY)).data?.notices
        .unreadCount,
    ).toBe(1);
    const upTo = new Date(kit.clock.now()).toISOString();
    await client.query(MARK_SEEN_MUTATION, { variables: { upTo } });
    expect((await client.query(NOTICES_QUERY)).data?.notices.seenUpTo).toBe(
      upTo,
    );
  });

  test("markNoticesRead takes a hundred ids at most", async () => {
    const { token } = await signedIn(kit, { phone: fakeE164(3) });
    const result = await kit.client(token).query(MARK_READ_MUTATION, {
      variables: {
        ids: Array.from({ length: 101 }, () => "0123456789abcdef01234567"),
      },
    });
    expect(codeOf(result)).toBe("validation.errors.invalid-input");
  });
});

describe("push subscriptions", () => {
  test("subscribe, then unsubscribe", async () => {
    const { token } = await signedIn(kit);
    const client = kit.client(token);
    const subscription = fakeSubscription(1);
    const subscribed = await client.query(SUBSCRIBE_PUSH_MUTATION, {
      variables: { subscription },
    });
    expect(subscribed.data?.subscribePush.endpoint).toBe(subscription.endpoint);
    const remove = async () =>
      (
        await client.query(UNSUBSCRIBE_PUSH_MUTATION, {
          variables: { endpoint: subscription.endpoint },
        })
      ).data?.unsubscribePush;
    expect(await remove()).toBe(true);
    expect(await remove()).toBe(false);
  });

  test("an endpoint outside the push services is refused", async () => {
    const { token } = await signedIn(kit);
    for (const endpoint of [
      "https://10.0.0.5/send",
      "https://push.example.com/send",
    ]) {
      const result = await kit.client(token).query(SUBSCRIBE_PUSH_MUTATION, {
        variables: { subscription: { ...fakeSubscription(1), endpoint } },
      });
      expect(codeOf(result)).toBe("notifications.errors.invalid-subscription");
    }
  });
});
