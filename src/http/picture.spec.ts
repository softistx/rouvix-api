import { describe, expect, test } from "bun:test";
import type { Viewer } from "../auth/access";
import { lazyPictureHandler, mayViewPicture } from "./picture";

const viewer = (id: string, suspendedAt: Date | null = null) =>
  ({ id, suspendedAt }) as Viewer;

describe("mayViewPicture", () => {
  // "mod" is a moderator or a platform admin, whatever the port says it is.
  const access = {
    isModerator: async (asked: { id: string }) => asked.id === "mod",
  };

  test("the signed-in caller sees their own picture, suspended or not", async () => {
    expect(await mayViewPicture(access, viewer("a"), "a")).toBe(true);
    expect(await mayViewPicture(access, viewer("a", new Date()), "a")).toBe(
      true,
    );
  });

  test("a moderator sees another account's, a suspended one none", async () => {
    expect(await mayViewPicture(access, viewer("mod"), "a")).toBe(true);
    expect(await mayViewPicture(access, viewer("mod", new Date()), "a")).toBe(
      false,
    );
  });

  test("nobody else does, and no session sees nothing", async () => {
    expect(await mayViewPicture(access, viewer("b"), "a")).toBe(false);
    expect(await mayViewPicture(access, null, "a")).toBe(false);
  });
});

describe("lazyPictureHandler", () => {
  const png = new Uint8Array([137, 80, 78, 71]);
  const handler = lazyPictureHandler(
    {
      user: (async () => ({
        picture: "https://clavix.test/avatars/a.png",
      })) as never,
    },
    {
      issuer: "https://clavix.test",
      fetch: (async () =>
        new Response(png, {
          headers: { "content-type": "image/png" },
        })) as unknown as typeof fetch,
    },
  );
  const request = () =>
    new Request("https://api.test/media/accounts/a/picture");
  const context = (allowed: boolean) =>
    ({ mayView: () => allowed }) as unknown as Parameters<typeof handler>[2] &
      object;

  test("streams only what the route's context allows", async () => {
    expect((await handler(request(), "a", context(true))).status).toBe(200);
    expect((await handler(request(), "a", context(false))).status).toBe(404);
  });
});
