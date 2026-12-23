import { describe, expect, test } from "bun:test";
import type { ChannelId, Notice } from "@softistx/notify";
import type { NotificationKind } from "./notifications.catalogue";
import { renderNotice } from "./notifications.render";

const render = (
  data: Notice["data"],
  channel: ChannelId,
  preview: boolean,
  locale = "fr",
  type: NotificationKind = "MATCH",
) =>
  renderNotice({ type, data } as Notice<NotificationKind>, {
    locale,
    channel,
    preview,
  });

const data = { listingId: "abc", preview: "Sac noir" };

describe("renderNotice", () => {
  test("without a preview, the fixed sentence and a link naming no item", () => {
    expect(render(data, "push", false)).toEqual({
      title: "Un objet pourrait correspondre à une de vos annonces.",
      href: "/me",
    });
  });

  test("with a preview, the title of the object and its page", () => {
    expect(render(data, "push", true, "en")).toEqual({
      title: "An item may match one of your listings.",
      body: "« Sac noir »",
      href: "/items/abc",
    });
  });

  test("the account's own list links to the listing, preview or not", () => {
    expect(render({ listingId: "abc" }, "inApp", true)).toEqual({
      title: "Un objet pourrait correspondre à une de vos annonces.",
      href: "/items/abc",
    });
  });

  test("a mail names no listing without a preview, an alert aside", () => {
    expect(render({ listingId: "abc" }, "mail", true)).toMatchObject({
      href: "/me",
    });
    expect(
      render({ listingId: "abc" }, "mail", false, "fr", "ALERT"),
    ).toMatchObject({ href: "/items/abc" });
  });

  test("data of an older shape renders without a throw", () => {
    expect(
      render({ preview: 3, listingId: null }, "push", true, "de", "MESSAGE"),
    ).toEqual({ title: "Vous avez un nouveau message.", href: "/messages" });
  });
});
