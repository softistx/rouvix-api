import { describe, expect, test } from "bun:test";
import { lazyPictureHandler, mayViewPicture } from "./picture";

describe("mayViewPicture", () => {
  test("only the signed-in caller sees their own picture", () => {
    expect(mayViewPicture({ id: "a" }, "a")).toBe(true);
    expect(mayViewPicture({ id: "a" }, "b")).toBe(false);
    expect(mayViewPicture(null, "a")).toBe(false);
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
  const context = (viewer: { id: string } | null) =>
    ({ viewer }) as Parameters<typeof handler>[2] & object;

  test("reads the viewer from the route's context", async () => {
    expect((await handler(request(), "a", context({ id: "a" }))).status).toBe(
      200,
    );
    expect((await handler(request(), "a", context({ id: "b" }))).status).toBe(
      404,
    );
    expect((await handler(request(), "a", context(null))).status).toBe(404);
  });
});
